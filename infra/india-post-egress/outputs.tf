output "static_egress_ip" {
  description = "Reserved public IP to submit to CEPT only after routing verification."
  value       = google_compute_address.india_post_egress.address
}

output "vpc_network_name" {
  description = "Dedicated India Post VPC network."
  value       = google_compute_network.india_post.name
}

output "direct_egress_subnet_name" {
  description = "Direct VPC subnet served by the static Cloud NAT gateway."
  value       = google_compute_subnetwork.direct_egress.name
}
