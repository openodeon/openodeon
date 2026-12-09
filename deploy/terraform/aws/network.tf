# Two public subnets for the edge and the server tasks, two isolated ones for the database. No NAT
# gateway: tasks get a public address to pull images and reach AWS APIs, and a security group that
# admits only the edge.

resource "aws_vpc" "this" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = local.id }
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = local.id }
}

resource "aws_subnet" "public" {
  count                   = 2
  vpc_id                  = aws_vpc.this.id
  availability_zone       = local.az[count.index]
  cidr_block              = cidrsubnet(var.vpc_cidr, 8, count.index)
  map_public_ip_on_launch = false

  tags = { Name = "${local.id}-public-${local.az[count.index]}" }
}

resource "aws_subnet" "database" {
  count             = local.external_db ? 0 : 2
  vpc_id            = aws_vpc.this.id
  availability_zone = local.az[count.index]
  cidr_block        = cidrsubnet(var.vpc_cidr, 8, 10 + count.index)

  tags = { Name = "${local.id}-database-${local.az[count.index]}" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }

  tags = { Name = "${local.id}-public" }
}

resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# The database subnets keep the VPC's main route table: local traffic only.

# --- Security groups --------------------------------------------------------------------------

resource "aws_security_group" "edge" {
  name        = "${local.id}-edge"
  description = "openodeon edge: HTTP and HTTPS from anywhere"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${local.id}-edge" }
}

resource "aws_vpc_security_group_ingress_rule" "edge_http" {
  security_group_id = aws_security_group.edge.id
  description       = "HTTP: ACME challenges and the redirect to HTTPS"
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_ingress_rule" "edge_https" {
  security_group_id = aws_security_group.edge.id
  description       = "HTTPS"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_ingress_rule" "edge_http3" {
  security_group_id = aws_security_group.edge.id
  description       = "HTTP/3"
  ip_protocol       = "udp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_egress_rule" "edge_all" {
  security_group_id = aws_security_group.edge.id
  description       = "Images, ACME, AWS APIs, the server and the database"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_security_group" "server" {
  name        = "${local.id}-server"
  description = "openodeon server tasks and the migrate step: port 3000 from the edge only"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${local.id}-server" }
}

resource "aws_vpc_security_group_ingress_rule" "server_from_edge" {
  security_group_id            = aws_security_group.server.id
  description                  = "Caddy and the site on the edge"
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 3000
  referenced_security_group_id = aws_security_group.edge.id
}

resource "aws_vpc_security_group_egress_rule" "server_all" {
  security_group_id = aws_security_group.server.id
  description       = "Images, S3, push services, DNS checks of custom domains, the database"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_security_group" "database" {
  count       = local.external_db ? 0 : 1
  name        = "${local.id}-database"
  description = "openodeon Postgres: from the server tasks, the migrate step and the edge (backups)"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${local.id}-database" }
}

resource "aws_vpc_security_group_ingress_rule" "database_from_server" {
  count                        = local.external_db ? 0 : 1
  security_group_id            = aws_security_group.database[0].id
  description                  = "Server tasks and the migrate step"
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  referenced_security_group_id = aws_security_group.server.id
}

resource "aws_vpc_security_group_ingress_rule" "database_from_edge" {
  count                        = local.external_db ? 0 : 1
  security_group_id            = aws_security_group.database[0].id
  description                  = "The nightly odeon backup, run on the edge"
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  referenced_security_group_id = aws_security_group.edge.id
}
