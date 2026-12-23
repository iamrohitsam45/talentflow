# ---------------------------------------------------------------- uploads
resource "aws_s3_bucket" "uploads" {
  bucket = "${local.name}-uploads-${local.account_id}"
}
resource "aws_s3_bucket_public_access_block" "uploads" {
  bucket                  = aws_s3_bucket.uploads.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_ownership_controls" "uploads" {
  bucket = aws_s3_bucket.uploads.id
  rule { object_ownership = "BucketOwnerEnforced" }
}
resource "aws_s3_bucket_server_side_encryption_configuration" "uploads" {
  bucket = aws_s3_bucket.uploads.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}
# Versioning stays off on purpose: an erased resume must not survive as an old version.
resource "aws_s3_bucket_lifecycle_configuration" "uploads" {
  bucket = aws_s3_bucket.uploads.id
  rule {
    id     = "abandoned-quarantine"
    status = "Enabled"
    filter { prefix = "quarantine/" }
    expiration { days = 3 }
  }
  rule {
    id     = "unfinished-uploads"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload { days_after_initiation = 1 }
  }
  rule {
    id     = "cheaper-storage"
    status = "Enabled"
    filter { prefix = "files/" }
    transition {
      days          = 60
      storage_class = "STANDARD_IA"
    }
  }
}
resource "aws_s3_bucket_cors_configuration" "uploads" {
  bucket = aws_s3_bucket.uploads.id
  cors_rule {
    allowed_methods = ["PUT", "GET"]
    allowed_origins = [local.web_url]
    allowed_headers = ["content-type"]
    max_age_seconds = 3000
  }
}
data "aws_iam_policy_document" "uploads_tls" {
  statement {
    sid       = "DenyPlainHttp"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.uploads.arn, "${aws_s3_bucket.uploads.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}
resource "aws_s3_bucket_policy" "uploads" {
  bucket = aws_s3_bucket.uploads.id
  policy = data.aws_iam_policy_document.uploads_tls.json
}

# ---------------------------------------------------------------- queue
resource "aws_sqs_queue" "dead_letter" {
  name                      = "${local.name}-jobs-dlq"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
}
resource "aws_sqs_queue" "jobs" {
  name = "${local.name}-jobs"
  # Longer than the slowest job, or SQS would hand it to a second worker.
  visibility_timeout_seconds = 300
  receive_wait_time_seconds  = 20
  sqs_managed_sse_enabled    = true
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dead_letter.arn
    maxReceiveCount     = 4
  })
}
resource "aws_sqs_queue_redrive_allow_policy" "dead_letter" {
  queue_url = aws_sqs_queue.dead_letter.id
  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.jobs.arn]
  })
}

# ---------------------------------------------------------------- redis: rate limits, cache, socket fan-out
resource "aws_elasticache_subnet_group" "main" {
  name       = local.name
  subnet_ids = aws_subnet.private[*].id
}
resource "random_password" "redis" {
  length  = 48
  special = false
}
resource "aws_elasticache_replication_group" "main" {
  replication_group_id       = local.name
  description                = "Rate limits, cache and Socket.IO fan-out"
  engine                     = "valkey"
  node_type                  = var.redis_node_type
  num_cache_clusters         = 1
  subnet_group_name          = aws_elasticache_subnet_group.main.name
  security_group_ids         = [aws_security_group.redis.id]
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  auth_token                 = random_password.redis.result
  apply_immediately          = true
}

# ---------------------------------------------------------------- secrets
# Terraform generates what it can. The rest starts empty and is filled in by hand, so real keys never
# pass through variables or version control. See docs/AWS_DEPLOYMENT.md.
resource "random_password" "signing" {
  length  = 48
  special = false
}
resource "aws_secretsmanager_secret" "generated" {
  name                    = "${local.name}/generated"
  recovery_window_in_days = 7
}
resource "aws_secretsmanager_secret_version" "generated" {
  secret_id = aws_secretsmanager_secret.generated.id
  secret_string = jsonencode({
    SIGNING_SECRET = random_password.signing.result
    REDIS_URL      = "rediss://:${random_password.redis.result}@${aws_elasticache_replication_group.main.primary_endpoint_address}:6379"
  })
}
resource "aws_secretsmanager_secret" "external" {
  name                    = "${local.name}/external"
  description             = "MONGODB_URI, CLERK_SECRET_KEY, CLERK_WEBHOOK_SECRET and the AI provider key"
  recovery_window_in_days = 7
}
