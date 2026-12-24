locals {
  required_services = toset([
    "compute.googleapis.com",
    "vpcaccess.googleapis.com",
  ])
}

resource "google_project_service" "required" {
  for_each           = local.required_services
  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

resource "google_compute_network" "india_post" {
  name                    = var.network_name
  auto_create_subnetworks = false
  routing_mode            = "REGIONAL"

  depends_on = [google_project_service.required]
}

# Serverless VPC Access connectors use a dedicated /28 subnet.
# This subnet is intentionally isolated from the app's existing VPC resources.
resource "google_compute_subnetwork" "connector" {
  name                     = var.subnet_name
  ip_cidr_range            = "10.84.0.0/28"
  region                   = var.region
  network                  = google_compute_network.india_post.id
  private_ip_google_access = true
}

resource "google_vpc_access_connector" "india_post" {
  name   = var.connector_name
  region = var.region

  subnet {
    name = google_compute_subnetwork.connector.name
  }

  machine_type  = "e2-micro"
  min_instances = 2
  max_instances = 3

  depends_on = [google_project_service.required]
}

resource "google_compute_address" "india_post_egress" {
  name         = "ww-india-post-egress-ip"
  address_type = "EXTERNAL"
  region       = var.region
  network_tier = "PREMIUM"
}

resource "google_compute_router" "india_post" {
  name    = "ww-india-post-router"
  region  = var.region
  network = google_compute_network.india_post.id
}

resource "google_compute_router_nat" "india_post" {
  name                               = "ww-india-post-nat"
  router                             = google_compute_router.india_post.name
  region                             = var.region
  nat_ip_allocate_option             = "MANUAL_ONLY"
  nat_ips                            = [google_compute_address.india_post_egress.self_link]
  source_subnetwork_ip_ranges_to_nat = "LIST_OF_SUBNETWORKS"

  subnetwork {
    name                    = google_compute_subnetwork.connector.id
    source_ip_ranges_to_nat = ["ALL_IP_RANGES"]
  }

  min_ports_per_vm = 64
}
