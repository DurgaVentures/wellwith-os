variable "project_id" {
  description = "Google Cloud project hosting WELLWITH OS Firebase/Cloud Functions."
  type        = string
  default     = "wellwithosnew"
}

variable "region" {
  description = "Region used by WELLWITH OS Cloud Functions and India Post UAT egress."
  type        = string
  default     = "asia-south1"
}

variable "network_name" {
  description = "Dedicated VPC network for India Post-connected serverless functions."
  type        = string
  default     = "ww-india-post-vpc"
}

variable "subnet_name" {
  description = "Dedicated /28 subnet used by the Serverless VPC Access connector."
  type        = string
  default     = "ww-india-post-connector"
}

variable "connector_name" {
  description = "Serverless VPC Access connector name (must meet Google's short name limit)."
  type        = string
  default     = "ww-india-post"
}
