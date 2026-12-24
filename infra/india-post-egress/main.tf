locals {
  required_services = toset([
    "compute.googleapis.com",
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

# Direct VPC egress uses a dedicated /26 subnet. No connector VMs are created.
resource "google_compute_subnetwork" "direct_egress" {
  name                     = var.subnet_name
  ip_cidr_range            = var.subnet_cidr
  region                   = var.region
  network                  = google_compute_network.india_post.id
  private_ip_google_access = true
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
    name                    = google_compute_subnetwork.direct_egress.id
    source_ip_ranges_to_nat = ["ALL_IP_RANGES"]
  }

  min_ports_per_vm = 64
}
