output "web_url" { value = local.web_url }
output "clerk_webhook_url" { value = "${local.web_url}/api/v1/webhooks/clerk" }
output "atlas_ip_allow_list" {
  description = "Add these addresses to the Atlas network access list"
  value       = [for e in aws_eip.nat : "${e.public_ip}/32"]
}
output "external_secret_name" {
  description = "Fill this in before the first deployment"
  value       = aws_secretsmanager_secret.external.name
}
output "github_actions_variables" {
  description = "Set these as variables of the GitHub 'production' environment"
  value = {
    AWS_REGION                 = var.region
    AWS_DEPLOY_ROLE_ARN        = aws_iam_role.deploy.arn
    ECR_API                    = aws_ecr_repository.app["api"].repository_url
    ECR_WORKER                 = aws_ecr_repository.app["worker"].repository_url
    ECS_CLUSTER                = aws_ecs_cluster.main.name
    TASK_FAMILY_PREFIX         = local.name
    WEB_BUCKET                 = aws_s3_bucket.web.id
    CLOUDFRONT_DISTRIBUTION_ID = aws_cloudfront_distribution.main.id
    WEB_URL                    = local.web_url
    VITE_CLERK_PUBLISHABLE_KEY = var.clerk_publishable_key
  }
}
