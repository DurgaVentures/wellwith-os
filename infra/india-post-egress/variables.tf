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
  description = "Dedicated VPC for India Post-only serverless calls."
  type        = string
  default     = "ww-india-post-vpc"
}

variable "subnet_name" {
  description = "Dedicated subnet used by Direct VPC egress."
  type        = string
  default     = "ww-india-post-direct"
}

variable "subnet_cidr" {
  description = "Private /26 subnet for Direct VPC egress; review overlap and scale before applying."
  type        = string
  default     = "10.84.0.0/26"
}
