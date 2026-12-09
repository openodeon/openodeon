# One openodeon install on AWS: a VPC without NAT, an edge machine (Caddy and the site) with an
# Elastic IP, the server as an ECS Fargate service reached through a private DNS name, RDS
# Postgres (or a Postgres of someone else's, var.external_database) and an S3 bucket. See README.md.
#
# The module configures no provider: the caller passes an aws provider for var.region. Every name
# that AWS keeps unique per account (IAM) or worldwide (S3) carries the install's name and region,
# and buckets a random suffix, so installs in several regions of one account never collide.

data "aws_region" "current" {}
data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  # e.g. odeon-eu-1-eu-west-3: at most 6 + 16 + 1 + 14 characters.
  id = "odeon-${var.name}-${var.region}"
  # The two zones of the subnets. Named ones stay put; the first two the region lists can change
  # when a zone is impaired or added, and a change replaces the subnets and what sits in them.
  az        = length(var.availability_zones) == 2 ? var.availability_zones : slice(data.aws_availability_zones.available.names, 0, 2)
  base_url  = "https://${var.api_host}"
  namespace = "${var.name}.odeon.internal"
  # The name Caddy and the site reach the server tasks at; one A record per running task.
  server_dns = "server.${local.namespace}"
  ssm_prefix = "/odeon/${var.name}"
}

resource "terraform_data" "region_check" {
  lifecycle {
    precondition {
      condition     = data.aws_region.current.region == var.region
      error_message = "var.region (${var.region}) is not the region of the aws provider passed to the module (${data.aws_region.current.region})."
    }
  }
}

resource "random_id" "suffix" {
  byte_length = 4
}
