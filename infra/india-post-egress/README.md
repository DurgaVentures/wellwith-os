# WELLWITH OS — India Post static egress (minimal-cost draft)

Use the existing Blaze-backed Google Cloud project `wellwithosnew` and region `asia-south1`. No new subscription, dedicated VM, load balancer, paid integration service or Serverless VPC Access connector is required. Google documents native Direct VPC egress for 2nd gen Cloud Run functions ([guide](https://docs.cloud.google.com/functions/docs/running/direct-vpc)).

The stack creates a dedicated private VPC and /26 subnet, one reserved regional external IPv4 address, one Cloud Router and manual Cloud NAT for that subnet only. No changes to existing POS, HR, WhatsApp or customer-store network/runtime settings. The project owner provisioned these exact five network resources using Cloud Shell on 24 December 2026, following read-only checks that the proposed resource names did not exist. The reserved public IP is recorded in the Cloud resource, not this repository.

## Cost and approval gate

Direct VPC egress avoids the recurring connector VM charges. The reserved NAT IP costs approximately USD 0.005/hour (USD 3.60/720 hours), plus Cloud NAT assignment, processing, egress, function invocations and applicable taxes. See [Google network pricing](https://cloud.google.com/vpc/network-pricing). No fixed monthly total is promised; verify actual region/currency and billing plan before approval. Keep function minimum instances at zero, small reviewed maximum, no extra paid services.

Verify whether any proposed connector resources were already created; if so, **do not apply this alternative over that state or destroy an IP**. Review an actual Terraform plan and explicit cost approval first. No automatic infrastructure apply in CI.

## Plan only before approval

The resources now exist outside Terraform state. **Do not run apply** until the six configured Terraform objects (including the already enabled Compute API) have been imported into protected, durable state, and an authenticated plan shows no unintended changes or replacements. The plan-only workflow is manual now and fails closed on existing resources. A future state migration must preserve the existing IP and NAT; never destroy or recreate them for adoption.

For a fresh unprovisioned environment only, run from this directory with an authorized project account:

```sh
terraform init
terraform plan -out=tfplan
```

Check project, region, no overlapping subnet and no unexpected modification/deletion. Use protected remote state before collaborative/production use. Keep local state, plan files, credentials and tokens out of Git. Apply the reviewed exact plan only with explicit approval.

## Attach only India Post Gen 2 function(s)

Use Google Cloud CLI v558+ and the documented Direct VPC settings for **only** the new dedicated India Post function:
- `--network=ww-india-post-vpc`
- `--subnet=ww-india-post-direct`
- `--direct-vpc-egress=all`
- `--region=asia-south1`

Keep runtime Node 22, authenticated invocation/active role checks, existing Secret Manager approach and minimum instances zero. Do not mix connector and direct egress. Firebase CLI deployment must explicitly preserve and verify Direct VPC configuration; if it cannot manage these fields, deploy this dedicated function separately with the documented gcloud Gen 2 deployment. Do not redeploy it via an unverified pipeline that would clear the route. No broad IAM changes; check required existing service agent permissions and request approval if extra scope is required. Handle potential cold-start networking delays with bounded read-only retries, never retry a booking with an unknown outcome.

## IP verification

Retrieve the already reserved address using `gcloud compute addresses describe ww-india-post-egress-ip --project=wellwithosnew --region=asia-south1 --format='value(address)'`. The `probe/` source is a read-only diagnostic; invoke only via authenticated IAM HTTPS and configure `EXPECTED_EGRESS_IP` from that command. Its fixed external IP-echo request sends no customer data, credentials, or tokens. It fails closed on a mismatch or network error. Deploy only the new diagnostic in the target project, with native Direct VPC all-traffic, min instances 0 and max instances 1, a least-privilege runtime identity and no public invocation permission. Do not alter existing function deployments or grant project-wide roles. Confirm the observed source matches the reserved address (including after cold start/revision update). Only then share the verified IP with CEPT; wait for whitelist confirmation before UAT API calls. Redact tokens/personal data from test responses and obtain owner approval before sending externally. Do not release the IP during whitelisting; changing it requires re-whitelisting.

References: [Static outbound IP](https://docs.cloud.google.com/run/docs/configuring/static-outbound-ip), [Direct VPC subnet and limits](https://docs.cloud.google.com/run/docs/configuring/vpc-direct-vpc), [VPC access cost comparison](https://docs.cloud.google.com/run/docs/configuring/connecting-vpc).
