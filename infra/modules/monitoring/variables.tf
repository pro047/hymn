variable "project" {
  type = string
}

variable "environment" {
  type = string
}

variable "alert_email" {
  type        = string
  description = "Address the error alarm mails. Stays Pending until the confirmation link in the first mail is clicked."
  sensitive   = true
}

variable "ec2_instance_id" {
  type = string
}

variable "db_instance_identifier" {
  type = string
}

variable "log_retention_days" {
  type    = number
  default = 30
}
