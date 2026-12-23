variable "project" {
  type    = string
  default = "talentflow"
}
variable "environment" {
  type    = string
  default = "production"
}
variable "region" {
  type    = string
  default = "ap-south-1"
}
variable "domain_name" {
  description = "Public address of the app, for example hire.example.com"
  type        = string
}
variable "route53_zone_id" {
  description = "Hosted zone that contains domain_name"
  type        = string
}
variable "image_tag" {
  description = "Image tag for the first deployment. CI manages later ones."
  type        = string
  default     = "latest"
}
variable "github_repository" {
  description = "owner/name of the repository allowed to deploy"
  type        = string
}
variable "create_github_oidc_provider" {
  description = "Set to false if this AWS account already has the GitHub OIDC provider"
  type        = bool
  default     = true
}
variable "clerk_publishable_key" {
  description = "Public by design. The secret key goes in Secrets Manager."
  type        = string
}
variable "clerk_frontend_api" {
  description = "Clerk Frontend API host, for example clerk.hire.example.com. Used in the Content-Security-Policy."
  type        = string
}
variable "email_from" {
  type    = string
  default = null
}
variable "ai_provider" {
  type    = string
  default = "anthropic"
  validation {
    condition     = contains(["mock", "anthropic", "openai"], var.ai_provider)
    error_message = "Use mock, anthropic or openai."
  }
}
variable "openai_model" {
  description = "Required when ai_provider is openai"
  type        = string
  default     = ""
}
variable "alarm_email" {
  type = string
}
variable "nat_gateway_per_az" {
  description = "true costs more and survives the loss of one zone"
  type        = bool
  default     = false
}
variable "api_min_tasks" {
  type    = number
  default = 2
}
variable "api_max_tasks" {
  type    = number
  default = 6
}
variable "worker_min_tasks" {
  type    = number
  default = 1
}
variable "worker_max_tasks" {
  type    = number
  default = 4
}
variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}
variable "log_retention_days" {
  type    = number
  default = 30
}
