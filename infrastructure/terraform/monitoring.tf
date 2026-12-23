resource "aws_sns_topic" "alarms" {
  name = "${local.name}-alarms"
}
resource "aws_sns_topic_subscription" "alarm_email" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}
# Pino writes level 50 for errors and 60 for fatal ones.
resource "aws_cloudwatch_log_metric_filter" "errors" {
  for_each       = toset(["api", "worker"])
  name           = "${local.name}-${each.key}-errors"
  log_group_name = aws_cloudwatch_log_group.app[each.key].name
  pattern        = "{ $.level >= 50 }"
  metric_transformation {
    name          = "${each.key}-errors"
    namespace     = local.name
    value         = "1"
    default_value = "0"
  }
}
locals {
  alarms = {
    api-errors = {
      description = "The API is logging errors", namespace = local.name, metric = "api-errors", statistic = "Sum", threshold = 10, periods = 1, dimensions = {}
    }
    worker-errors = {
      description = "Background jobs are failing", namespace = local.name, metric = "worker-errors", statistic = "Sum", threshold = 10, periods = 1, dimensions = {}
    }
    http-5xx = {
      description = "Users are seeing server errors", namespace = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", statistic = "Sum", threshold = 10, periods = 1
      dimensions  = { LoadBalancer = aws_lb.api.arn_suffix }
    }
    unhealthy-api = {
      description = "An API task is failing health checks", namespace = "AWS/ApplicationELB", metric = "UnHealthyHostCount", statistic = "Maximum", threshold = 0, periods = 3
      dimensions  = { LoadBalancer = aws_lb.api.arn_suffix, TargetGroup = aws_lb_target_group.api.arn_suffix }
    }
    dead-letters = {
      description = "A job failed every retry", namespace = "AWS/SQS", metric = "ApproximateNumberOfMessagesVisible", statistic = "Maximum", threshold = 0, periods = 1
      dimensions  = { QueueName = aws_sqs_queue.dead_letter.name }
    }
    queue-delay = {
      description = "Jobs are waiting more than 10 minutes", namespace = "AWS/SQS", metric = "ApproximateAgeOfOldestMessage", statistic = "Maximum", threshold = 600, periods = 2
      dimensions  = { QueueName = aws_sqs_queue.jobs.name }
    }
  }
}
resource "aws_cloudwatch_metric_alarm" "app" {
  for_each            = local.alarms
  alarm_name          = "${local.name}-${each.key}"
  alarm_description   = each.value.description
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  statistic           = each.value.statistic
  threshold           = each.value.threshold
  evaluation_periods  = each.value.periods
  dimensions          = each.value.dimensions
  period              = 300
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}
