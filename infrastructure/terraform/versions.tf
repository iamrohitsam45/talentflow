terraform {
  required_version = ">= 1.10"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
  # State holds sensitive values. Keep it in a private, encrypted bucket:
  #   terraform init -backend-config=backend.hcl
  backend "s3" {}
}

provider "aws" {
  region = var.region
  default_tags { tags = local.tags }
}

# CloudFront only accepts certificates from us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags { tags = local.tags }
}

locals {
  name       = "${var.project}-${var.environment}"
  tags       = { Project = var.project, Environment = var.environment, ManagedBy = "terraform" }
  azs        = slice(data.aws_availability_zones.available.names, 0, 2)
  account_id = data.aws_caller_identity.current.account_id
  web_url    = "https://${var.domain_name}"
  api_origin = "origin.${var.domain_name}"
}

data "aws_availability_zones" "available" { state = "available" }
data "aws_caller_identity" "current" {}
