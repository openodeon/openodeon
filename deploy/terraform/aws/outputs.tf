# No output carries a secret. The deploy job reads the names it needs to run the migrate step,
# roll the service and reach the edge.

output "edge_ip" {
  description = "The Elastic IP. Point the API host and *.<site_base_domain> here; organizers point apex domains here."
  value       = aws_eip.edge.public_ip
}

output "api_url" {
  description = "ODEON_BASE_URL. The admin is at <api_url>/admin."
  value       = local.base_url
}

output "files_bucket" {
  description = "The bucket of the install's files."
  value       = aws_s3_bucket.files.id
}

output "files_bucket_arn" {
  description = "The files bucket's ARN, for a policy that lets a CDN read the rendered media variants under media-variants/."
  value       = aws_s3_bucket.files.arn
}

output "files_bucket_domain_name" {
  description = "The files bucket's regional domain name, as a CDN's origin."
  value       = aws_s3_bucket.files.bucket_regional_domain_name
}

output "backups_bucket" {
  description = "The bucket the nightly odeon backup writes to."
  value       = aws_s3_bucket.backups.id
}

output "cluster_name" {
  description = "ECS cluster."
  value       = aws_ecs_cluster.this.name
}

output "service_name" {
  description = "ECS service of the server."
  value       = aws_ecs_service.server.name
}

output "server_task_definition" {
  description = "ARN of the server task definition revision this apply registered. The deploy job moves the service to it."
  value       = aws_ecs_task_definition.server.arn
}

output "migrate_task_definition" {
  description = "ARN of the migrate task definition revision. The deploy job runs it once before moving the service."
  value       = aws_ecs_task_definition.migrate.arn
}

output "task_subnets" {
  description = "Subnets to run the migrate step in."
  value       = aws_subnet.public[*].id
}

output "task_security_group" {
  description = "Security group to run the migrate step with."
  value       = aws_security_group.server.id
}

output "edge_instance_id" {
  description = "EC2 instance of the edge, for Systems Manager."
  value       = aws_instance.edge.id
}

output "server_dns_name" {
  description = "Private DNS name of the server tasks inside the VPC."
  value       = local.server_dns
}

output "owner_database_url_parameter" {
  description = "Name of the SecureString parameter holding the owner connection (the parameter, not its value)."
  value       = aws_ssm_parameter.owner_database_url.name
}

output "log_groups" {
  description = "CloudWatch log groups of the install."
  value = {
    server   = aws_cloudwatch_log_group.server.name
    migrate  = aws_cloudwatch_log_group.migrate.name
    edge     = aws_cloudwatch_log_group.edge.name
    database = one(aws_cloudwatch_log_group.database[*].name)
  }
}
