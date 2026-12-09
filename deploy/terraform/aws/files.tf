# Two private buckets: the files of the install (the server's S3 driver), and the nightly odeon
# backups, which are what a customer leaves with. Names carry the region and a random suffix:
# bucket names are global.
#
# The server's S3 driver signs with a static key pair (aws4fetch, no session token), so it cannot
# use the task role's temporary credentials. An IAM user limited to the files bucket holds the key.

resource "aws_s3_bucket" "files" {
  bucket = "${local.id}-files-${random_id.suffix.hex}"
}

resource "aws_s3_bucket_public_access_block" "files" {
  bucket                  = aws_s3_bucket.files.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "files" {
  bucket = aws_s3_bucket.files.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "files" {
  bucket = aws_s3_bucket.files.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "files" {
  bucket = aws_s3_bucket.files.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "files" {
  bucket = aws_s3_bucket.files.id

  rule {
    id     = "previous-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = var.files_noncurrent_days
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  # Rendered media variants (media-variants/, the server's stored renders). The server removes
  # them with their media item or their organization; this bounds what it never removes (the
  # variants of a replaced file, of an older signing key) and how long a CDN reading the bucket
  # still answers for a deleted item. An expired variant that is asked for again is rendered again.
  dynamic "rule" {
    for_each = var.media_variants_expiration_days > 0 ? [1] : []
    content {
      id     = "media-variants"
      status = "Enabled"
      filter {
        prefix = "media-variants/"
      }
      expiration {
        days = var.media_variants_expiration_days
      }
      noncurrent_version_expiration {
        noncurrent_days = 1
      }
    }
  }

  depends_on = [aws_s3_bucket_versioning.files]
}

resource "aws_iam_user" "files" {
  name = "${local.id}-files"
  path = "/odeon/"
}

resource "aws_iam_user_policy" "files" {
  name = "files-bucket"
  user = aws_iam_user.files.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.files.arn
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.files.arn}/*"
      },
    ]
  })
}

resource "aws_iam_access_key" "files" {
  user = aws_iam_user.files.name
}

# `odeon backup` lists and hashes every object of the files bucket (objects.json) with a static key,
# as the server's driver does. It runs on the edge, which should not hold a key that can write or
# delete files: this user may only list and read.
resource "aws_iam_user" "files_read" {
  name = "${local.id}-files-read"
  path = "/odeon/"
}

resource "aws_iam_user_policy" "files_read" {
  name = "files-bucket-read"
  user = aws_iam_user.files_read.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.files.arn
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.files.arn}/*"
      },
    ]
  })
}

resource "aws_iam_access_key" "files_read" {
  user = aws_iam_user.files_read.name
}

# --- Backups ----------------------------------------------------------------------------------

resource "aws_s3_bucket" "backups" {
  bucket = "${local.id}-backups-${random_id.suffix.hex}"
}

resource "aws_s3_bucket_public_access_block" "backups" {
  bucket                  = aws_s3_bucket.backups.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id

  rule {
    id     = "expire"
    status = "Enabled"
    filter {}
    expiration {
      days = var.backup_retention_days
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }
}
