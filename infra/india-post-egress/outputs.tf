output "static_egress_ip" {
  description = "Reserved regional public IP to submit to India Post CEPT after routing verification."
  value       = google_compute_address.india_post_egress.address
}

output "vpc_connector_name" {
  description = "Fully-qualified Serverless VPC Access connector resource name for India Post functions."
  value       = google_vpc_access_connector.india_post.id
}

output "vpc_network_name" {
  description = "Dedicated VPC network used by the India Post connector."
  value       = google_compute_network.india_post.name
}

output "connector_subnet_name" {
  description = "Dedicated connector subnet served by the static Cloud NAT gateway."
  value       = google_compute_subnetwork.connector.name
}
