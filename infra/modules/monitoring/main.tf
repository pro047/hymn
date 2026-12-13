locals {
  name_prefix      = "${var.project}-${var.environment}"
  metric_namespace = "${var.project}/${var.environment}"
}

# The backend container ships stdout here through the docker awslogs driver
# (docker-compose.prod.yml). Before this, a deploy recreated the container and
# every earlier log line went with it.
resource "aws_cloudwatch_log_group" "backend" {
  name              = "/${var.project}/${var.environment}/backend"
  retention_in_days = var.log_retention_days
}

# Counts the JSON lines app.request_log writes at ERROR. Non-JSON lines (uvicorn
# startup banners) never match a JSON pattern, so a backend that cannot boot is
# left to the external uptime check rather than to this alarm.
resource "aws_cloudwatch_log_metric_filter" "backend_errors" {
  name           = "${local.name_prefix}-backend-errors"
  log_group_name = aws_cloudwatch_log_group.backend.name
  pattern        = "{ $.level = \"ERROR\" }"

  metric_transformation {
    name      = "BackendErrors"
    namespace = local.metric_namespace
    value     = "1"
  }
}

resource "aws_sns_topic" "alerts" {
  name = "${local.name_prefix}-alerts"
}

resource "aws_sns_topic_subscription" "alerts_email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

resource "aws_cloudwatch_metric_alarm" "backend_errors" {
  alarm_name        = "${local.name_prefix}-backend-errors"
  alarm_description = "One or more ERROR lines in ${aws_cloudwatch_log_group.backend.name} within 5 minutes"

  namespace           = local.metric_namespace
  metric_name         = aws_cloudwatch_log_metric_filter.backend_errors.metric_transformation[0].name
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"

  # The filter emits nothing while there are no errors. Missing has to read as
  # healthy, or the alarm sits in INSUFFICIENT_DATA and never mails at all.
  treat_missing_data = "notBreaching"

  alarm_actions = [aws_sns_topic.alerts.arn]
}
