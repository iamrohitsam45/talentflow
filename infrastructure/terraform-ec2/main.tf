# Low-cost alternative for students and portfolios: one server running Docker Compose.
# There is no redundancy. Do not use it for real candidates.
terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}
provider "aws" {
  region = var.region
  default_tags { tags = { Project = "talentflow-demo", ManagedBy = "terraform" } }
}
variable "region" {
  type    = string
  default = "ap-south-1"
}
variable "instance_type" {
  description = "ClamAV needs about 1.5 GB, so 4 GB in total is the practical minimum"
  type        = string
  default     = "t3a.medium"
}
variable "repository_url" {
  description = "HTTPS address of a public copy of this repository"
  type        = string
}

data "aws_caller_identity" "current" {}
data "aws_vpc" "default" { default = true }
data "aws_ssm_parameter" "al2023" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

resource "aws_s3_bucket" "uploads" {
  bucket        = "talentflow-demo-uploads-${data.aws_caller_identity.current.account_id}"
  force_destroy = true # Demo data only
}
resource "aws_s3_bucket_public_access_block" "uploads" {
  bucket                  = aws_s3_bucket.uploads.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_server_side_encryption_configuration" "uploads" {
  bucket = aws_s3_bucket.uploads.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}
resource "aws_s3_bucket_lifecycle_configuration" "uploads" {
  bucket = aws_s3_bucket.uploads.id
  rule {
    id     = "demo-cleanup"
    status = "Enabled"
    filter {}
    expiration { days = 30 }
  }
}
# The browser uploads large files straight here. The final address is not known yet, and every
# upload already needs a signed URL, so any origin may try.
resource "aws_s3_bucket_cors_configuration" "uploads" {
  bucket = aws_s3_bucket.uploads.id
  cors_rule {
    allowed_methods = ["PUT", "GET"]
    allowed_origins = ["*"]
    allowed_headers = ["content-type"]
  }
}

resource "aws_iam_role" "server" {
  name = "talentflow-demo-server"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "ec2.amazonaws.com" } }]
  })
}
# Shell access goes through Session Manager, so port 22 stays closed and there are no SSH keys.
resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.server.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}
resource "aws_iam_role_policy" "storage" {
  name = "uploads"
  role = aws_iam_role.server.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], Resource = "${aws_s3_bucket.uploads.arn}/*" },
      { Effect = "Allow", Action = "s3:ListBucket", Resource = aws_s3_bucket.uploads.arn },
    ]
  })
}
resource "aws_iam_instance_profile" "server" {
  name = "talentflow-demo-server"
  role = aws_iam_role.server.name
}
resource "aws_security_group" "server" {
  name        = "talentflow-demo-server"
  description = "Web traffic only"
  vpc_id      = data.aws_vpc.default.id
}
resource "aws_vpc_security_group_ingress_rule" "web" {
  for_each          = toset(["80", "443"])
  security_group_id = aws_security_group.server.id
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = tonumber(each.key)
  to_port           = tonumber(each.key)
  ip_protocol       = "tcp"
}
resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.server.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}
resource "aws_instance" "server" {
  ami                    = data.aws_ssm_parameter.al2023.insecure_value
  instance_type          = var.instance_type
  iam_instance_profile   = aws_iam_instance_profile.server.name
  vpc_security_group_ids = [aws_security_group.server.id]
  metadata_options {
    http_tokens = "required"
    # Containers are one network hop further away.
    http_put_response_hop_limit = 2
  }
  root_block_device {
    volume_size = 30
    volume_type = "gp3"
    encrypted   = true
  }
  user_data = <<-BASH
    #!/bin/bash
    set -euo pipefail
    dnf install -y docker git
    systemctl enable --now docker
    mkdir -p /usr/local/lib/docker/cli-plugins
    curl -fsSL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-x86_64" -o /usr/local/lib/docker/cli-plugins/docker-compose
    curl -fsSL "https://github.com/docker/buildx/releases/download/v0.24.0/buildx-v0.24.0.linux-amd64" -o /usr/local/lib/docker/cli-plugins/docker-buildx
    chmod +x /usr/local/lib/docker/cli-plugins/*
    git clone --depth 1 "${var.repository_url}" /opt/talentflow
    # Secrets are added by hand in a Session Manager shell. See docs/AWS_DEPLOYMENT.md.
  BASH
  tags      = { Name = "talentflow-demo" }
  lifecycle { ignore_changes = [ami] }
}
resource "aws_eip" "server" {
  instance = aws_instance.server.id
  domain   = "vpc"
}
output "public_ip" { value = aws_eip.server.public_ip }
output "uploads_bucket" { value = aws_s3_bucket.uploads.id }
output "connect_command" { value = "aws ssm start-session --region ${var.region} --target ${aws_instance.server.id}" }
