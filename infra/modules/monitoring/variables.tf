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

variable "log_retention_days" {
  type    = number
  default = 30
}
