# Alarms, mailed to alarm_email. Without it none is created and nobody is told when the install
# is in trouble. Each alarm is on a metric AWS records by itself: there is no agent on the edge,
# so its memory and disk are not watched.

locals {
  alarms = var.alarm_email != ""
  # An alarm tells when it starts and when it ends.
  alarm_actions = local.alarms ? [aws_sns_topic.alarms[0].arn] : []
}

resource "aws_sns_topic" "alarms" {
  count = local.alarms ? 1 : 0
  name  = "${local.id}-alarms"
}

# The address confirms the subscription from the mail AWS sends it.
resource "aws_sns_topic_subscription" "alarms" {
  count     = local.alarms ? 1 : 0
  topic_arn = aws_sns_topic.alarms[0].arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

# --- Edge -------------------------------------------------------------------------------------

# The host under the edge failed: EC2 moves the instance to another one, with its disk, its
# address and its certificates.
resource "aws_cloudwatch_metric_alarm" "edge_system" {
  count               = local.alarms ? 1 : 0
  alarm_name          = "${local.id}-edge-system-check"
  alarm_description   = "The edge's host failed its status check. EC2 recovers the instance."
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed_System"
  dimensions          = { InstanceId = aws_instance.edge.id }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 2
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  alarm_actions       = concat(local.alarm_actions, ["arn:${data.aws_partition.current.partition}:automate:${var.region}:ec2:recover"])
  ok_actions          = local.alarm_actions
}

# The instance itself stopped answering (out of memory, a full disk, a kernel that hangs): a
# reboot brings Caddy and the site back.
resource "aws_cloudwatch_metric_alarm" "edge_instance" {
  count               = local.alarms ? 1 : 0
  alarm_name          = "${local.id}-edge-instance-check"
  alarm_description   = "The edge failed its instance status check for 5 minutes. EC2 reboots it."
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed_Instance"
  dimensions          = { InstanceId = aws_instance.edge.id }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 5
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  alarm_actions       = concat(local.alarm_actions, ["arn:${data.aws_partition.current.partition}:automate:${var.region}:ec2:reboot"])
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "edge_cpu" {
  count               = local.alarms ? 1 : 0
  alarm_name          = "${local.id}-edge-cpu"
  alarm_description   = "The edge's CPU has been above 80% for 15 minutes."
  namespace           = "AWS/EC2"
  metric_name         = "CPUUtilization"
  dimensions          = { InstanceId = aws_instance.edge.id }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = 80
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

# --- Server -----------------------------------------------------------------------------------

# ECS records a service's CPU only while it has running tasks: no data is no server.
resource "aws_cloudwatch_metric_alarm" "server_down" {
  count               = local.alarms ? 1 : 0
  alarm_name          = "${local.id}-server-down"
  alarm_description   = "No server task has run for 3 minutes."
  namespace           = "AWS/ECS"
  metric_name         = "CPUUtilization"
  dimensions          = { ClusterName = aws_ecs_cluster.this.name, ServiceName = aws_ecs_service.server.name }
  statistic           = "SampleCount"
  period              = 60
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "server_cpu" {
  count               = local.alarms ? 1 : 0
  alarm_name          = "${local.id}-server-cpu"
  alarm_description   = "The server tasks' CPU has been above 80% for 15 minutes: add a task (server_count)."
  namespace           = "AWS/ECS"
  metric_name         = "CPUUtilization"
  dimensions          = { ClusterName = aws_ecs_cluster.this.name, ServiceName = aws_ecs_service.server.name }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = 80
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "server_memory" {
  count               = local.alarms ? 1 : 0
  alarm_name          = "${local.id}-server-memory"
  alarm_description   = "The server tasks' memory has been above 85% for 15 minutes."
  namespace           = "AWS/ECS"
  metric_name         = "MemoryUtilization"
  dimensions          = { ClusterName = aws_ecs_cluster.this.name, ServiceName = aws_ecs_service.server.name }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = 85
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

# --- Database ---------------------------------------------------------------------------------

locals {
  # No database alarms for an external database: its metrics are its provider's.
  db_alarms     = local.alarms && !local.external_db
  db_dimensions = local.external_db ? {} : { DBInstanceIdentifier = aws_db_instance.this[0].identifier }
}

resource "aws_cloudwatch_metric_alarm" "db_storage" {
  count               = local.db_alarms ? 1 : 0
  alarm_name          = "${local.id}-db-storage"
  alarm_description   = "The database has less than 4 GiB of free disk."
  namespace           = "AWS/RDS"
  metric_name         = "FreeStorageSpace"
  dimensions          = local.db_dimensions
  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "LessThanThreshold"
  threshold           = 4 * 1024 * 1024 * 1024
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "db_memory" {
  count               = local.db_alarms ? 1 : 0
  alarm_name          = "${local.id}-db-memory"
  alarm_description   = "The database has had less than 100 MiB of free memory for 15 minutes."
  namespace           = "AWS/RDS"
  metric_name         = "FreeableMemory"
  dimensions          = local.db_dimensions
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = 100 * 1024 * 1024
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "db_cpu" {
  count               = local.db_alarms ? 1 : 0
  alarm_name          = "${local.id}-db-cpu"
  alarm_description   = "The database's CPU has been above 80% for 15 minutes."
  namespace           = "AWS/RDS"
  metric_name         = "CPUUtilization"
  dimensions          = local.db_dimensions
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = 80
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

# A burstable class (db.t*) runs on CPU credits. Out of credits it is held at its baseline, a
# fraction of a vCPU. Other classes record no such metric, and missing data is not an alarm.
resource "aws_cloudwatch_metric_alarm" "db_cpu_credits" {
  count               = local.db_alarms ? 1 : 0
  alarm_name          = "${local.id}-db-cpu-credits"
  alarm_description   = "The database has fewer than 30 CPU credits left."
  namespace           = "AWS/RDS"
  metric_name         = "CPUCreditBalance"
  dimensions          = local.db_dimensions
  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 2
  comparison_operator = "LessThanThreshold"
  threshold           = 30
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}
