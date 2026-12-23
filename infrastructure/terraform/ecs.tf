resource "aws_ecr_repository" "app" {
  for_each             = toset(["api", "worker"])
  name                 = "${local.name}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true
  image_scanning_configuration { scan_on_push = true }
}
resource "aws_ecr_lifecycle_policy" "app" {
  for_each   = aws_ecr_repository.app
  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 20 images for rollback"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 20 }
      action       = { type = "expire" }
    }]
  })
}
resource "aws_cloudwatch_log_group" "app" {
  for_each          = toset(["api", "worker", "clamav"])
  name              = "/${local.name}/${each.key}"
  retention_in_days = var.log_retention_days
}
resource "aws_ecs_cluster" "main" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

locals {
  environment = [for k, v in {
    NODE_ENV              = "production"
    LOG_LEVEL             = "info"
    API_PORT              = "4000"
    WEB_ORIGIN            = local.web_url
    API_PUBLIC_URL        = local.web_url
    TRUST_PROXY_HOPS      = "2" # CloudFront, then the load balancer
    AUTH_MODE             = "clerk"
    CLERK_PUBLISHABLE_KEY = var.clerk_publishable_key
    STORAGE_DRIVER        = "s3"
    S3_BUCKET             = aws_s3_bucket.uploads.id
    AWS_REGION            = var.region
    QUEUE_DRIVER          = "sqs"
    SQS_QUEUE_URL         = aws_sqs_queue.jobs.url
    EMAIL_DRIVER          = "ses"
    EMAIL_FROM            = coalesce(var.email_from, "TalentFlow AI <no-reply@${var.domain_name}>")
    SCANNER_DRIVER        = "clamav"
    CLAMAV_HOST           = "127.0.0.1" # Sidecar in the worker task
    AI_PROVIDER           = var.ai_provider
    OPENAI_MODEL          = var.openai_model
  } : { name = k, value = v }]
  external_keys = concat(
    ["MONGODB_URI", "CLERK_SECRET_KEY", "CLERK_WEBHOOK_SECRET"],
    var.ai_provider == "anthropic" ? ["ANTHROPIC_API_KEY"] : var.ai_provider == "openai" ? ["OPENAI_API_KEY"] : [],
  )
  secrets = concat(
    [for k in ["SIGNING_SECRET", "REDIS_URL"] : { name = k, valueFrom = "${aws_secretsmanager_secret.generated.arn}:${k}::" }],
    [for k in local.external_keys : { name = k, valueFrom = "${aws_secretsmanager_secret.external.arn}:${k}::" }],
  )
  logs = { for s in ["api", "worker", "clamav"] : s => {
    logDriver = "awslogs"
    options = {
      awslogs-group         = aws_cloudwatch_log_group.app[s].name
      awslogs-region        = var.region
      awslogs-stream-prefix = s
    }
  } }
}

resource "aws_ecs_task_definition" "api" {
  family                   = "${local.name}-api"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.api.arn
  runtime_platform {
    cpu_architecture        = "X86_64"
    operating_system_family = "LINUX"
  }
  container_definitions = jsonencode([{
    name                   = "api"
    image                  = "${aws_ecr_repository.app["api"].repository_url}:${var.image_tag}"
    essential              = true
    readonlyRootFilesystem = true
    portMappings           = [{ containerPort = 4000, protocol = "tcp" }]
    environment            = local.environment
    secrets                = local.secrets
    logConfiguration       = local.logs["api"]
    stopTimeout            = 30
    healthCheck = {
      command     = ["CMD", "node", "-e", "fetch('http://127.0.0.1:4000/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
      interval    = 30
      timeout     = 5
      retries     = 3
      startPeriod = 30
    }
  }])
}
resource "aws_ecs_task_definition" "worker" {
  family                   = "${local.name}-worker"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 4096 # ClamAV keeps its signatures in memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.worker.arn
  runtime_platform {
    cpu_architecture        = "X86_64"
    operating_system_family = "LINUX"
  }
  volume { name = "tmp" }
  container_definitions = jsonencode([
    {
      name                   = "worker"
      image                  = "${aws_ecr_repository.app["worker"].repository_url}:${var.image_tag}"
      essential              = true
      readonlyRootFilesystem = true
      mountPoints            = [{ sourceVolume = "tmp", containerPath = "/tmp" }]
      environment            = local.environment
      secrets                = local.secrets
      logConfiguration       = local.logs["worker"]
      stopTimeout            = 60
      dependsOn              = [{ containerName = "clamav", condition = "HEALTHY" }]
      healthCheck = {
        command     = ["CMD", "node", "-e", "process.exit(Date.now()-Number(require('fs').readFileSync('/tmp/worker-alive','utf8'))<180000?0:1)"]
        interval    = 60
        timeout     = 5
        retries     = 3
        startPeriod = 120
      }
    },
    {
      name             = "clamav"
      image            = "clamav/clamav:1.4"
      essential        = true
      logConfiguration = local.logs["clamav"]
      healthCheck = {
        command     = ["CMD-SHELL", "clamdcheck.sh || exit 1"]
        interval    = 30
        timeout     = 10
        retries     = 5
        startPeriod = 300
      }
    },
  ])
}

resource "aws_ecs_service" "api" {
  name                              = "api"
  cluster                           = aws_ecs_cluster.main.id
  task_definition                   = aws_ecs_task_definition.api.arn
  desired_count                     = var.api_min_tasks
  launch_type                       = "FARGATE"
  health_check_grace_period_seconds = 60
  network_configuration {
    subnets         = aws_subnet.private[*].id
    security_groups = [aws_security_group.tasks.id]
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.api.arn
    container_name   = "api"
    container_port   = 4000
  }
  # A release that never becomes healthy is rolled back without anyone watching.
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  lifecycle { ignore_changes = [task_definition, desired_count] }
  depends_on = [aws_lb_listener_rule.from_cloudfront]
}
resource "aws_ecs_service" "worker" {
  name            = "worker"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.worker.arn
  desired_count   = var.worker_min_tasks
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = aws_subnet.private[*].id
    security_groups = [aws_security_group.tasks.id]
  }
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  lifecycle { ignore_changes = [task_definition, desired_count] }
}

# ---------------------------------------------------------------- scaling
resource "aws_appautoscaling_target" "app" {
  for_each = {
    api    = { min = var.api_min_tasks, max = var.api_max_tasks }
    worker = { min = var.worker_min_tasks, max = var.worker_max_tasks }
  }
  service_namespace  = "ecs"
  scalable_dimension = "ecs:service:DesiredCount"
  resource_id        = "service/${aws_ecs_cluster.main.name}/${each.key}"
  min_capacity       = each.value.min
  max_capacity       = each.value.max
  depends_on         = [aws_ecs_service.api, aws_ecs_service.worker]
}
resource "aws_appautoscaling_policy" "api_cpu" {
  name               = "cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = "ecs"
  scalable_dimension = "ecs:service:DesiredCount"
  resource_id        = aws_appautoscaling_target.app["api"].resource_id
  target_tracking_scaling_policy_configuration {
    target_value       = 60
    scale_in_cooldown  = 300
    scale_out_cooldown = 60
    predefined_metric_specification { predefined_metric_type = "ECSServiceAverageCPUUtilization" }
  }
}
resource "aws_appautoscaling_policy" "worker_queue" {
  name               = "queue-depth"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = "ecs"
  scalable_dimension = "ecs:service:DesiredCount"
  resource_id        = aws_appautoscaling_target.app["worker"].resource_id
  target_tracking_scaling_policy_configuration {
    target_value       = 20
    scale_in_cooldown  = 300
    scale_out_cooldown = 60
    customized_metric_specification {
      namespace   = "AWS/SQS"
      metric_name = "ApproximateNumberOfMessagesVisible"
      statistic   = "Average"
      dimensions {
        name  = "QueueName"
        value = aws_sqs_queue.jobs.name
      }
    }
  }
}
