# RDS Postgres. The master user is the owner role: it owns the schema and runs the migrate step,
# which creates the odeon_app group role and the server's login role. On RDS the master user is
# not a superuser, so unlike the Compose install it is subject to FORCE ROW LEVEL SECURITY.
#
# None of it with var.external_database: the database is someone else's, and secrets.tf builds
# the connections from the variable.

resource "aws_db_subnet_group" "this" {
  count = local.external_db ? 0 : 1

  name       = local.id
  subnet_ids = aws_subnet.database[*].id
}

resource "aws_cloudwatch_log_group" "database" {
  count = local.external_db ? 0 : 1

  # The name RDS writes the exported postgresql log to. Created first so it has a retention.
  name              = "/aws/rds/instance/${local.id}/postgresql"
  retention_in_days = var.log_retention_days
}

resource "aws_db_instance" "this" {
  count = local.external_db ? 0 : 1

  identifier     = local.id
  engine         = "postgres"
  engine_version = var.db_engine_version
  instance_class = var.db_instance_class
  multi_az       = var.db_multi_az

  allocated_storage     = var.db_allocated_storage
  max_allocated_storage = var.db_max_allocated_storage
  storage_type          = "gp3"
  storage_encrypted     = true

  db_name  = local.db_name
  username = local.owner_user
  password = random_password.owner_db[0].result

  db_subnet_group_name   = aws_db_subnet_group.this[0].name
  vpc_security_group_ids = [aws_security_group.database[0].id]
  publicly_accessible    = false

  # Automated backups are what point-in-time restore replays.
  backup_retention_period    = var.db_backup_retention_days
  copy_tags_to_snapshot      = true
  auto_minor_version_upgrade = true
  apply_immediately          = var.db_apply_immediately

  deletion_protection       = var.db_deletion_protection
  skip_final_snapshot       = false
  final_snapshot_identifier = "${local.id}-final"

  enabled_cloudwatch_logs_exports = ["postgresql"]

  depends_on = [aws_cloudwatch_log_group.database]
}
