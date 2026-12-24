# WELLWITH OS — India Post static egress (minimal-cost draft)

Use the existing Blaze-backed Google Cloud project `wellwithosnew` and region `asia-south1`. No new subscription, dedicated VM, load balancer, paid integration service or Serverless VPC Access connector is required. Google documents native Direct VPC egress for 2nd gen Cloud Run functions ([guide](https://docs.cloud.google.com/functions/docs/running/direct-vpc)).

The stack creates a dedicated private VPC and /26 subnet, one reserved regional external IPv4 address, one Cloud Router and manual Cloud NAT for that subnet only. No changes to existing POS, HR, WhatsApp or customer-store network/runtime settings. No resources have been provisioned by this change.

## Cost and approval gate

Direct VPC egress avoids the recurring connector VM charges. The reserved NAT IP costs approximately USD 0.005/hour (USD 3.60/720 hours), plus Cloud NAT assignment, processing, egress, function invocations and applicable taxes. See [Google network pricing](https://cloud.google.com/vpc/network-pricing). No fixed monthly total is promised; verify actual region/currency and billing plan before approval. Keep function minimum instances at zero, small reviewed maximum, no extra paid services.

Verify whether any proposed connector resources were already created; if so, **do not apply this alternative over that state or destroy an IP**. Review an actual Terraform plan and explicit cost approval first. No automatic infrastructure apply in CI.

## Plan only before approval

Run from this directory with an authorized project account:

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

After approved apply, retrieve `terraform output -raw static_egress_ip`. Deploy an authenticated read-only diagnostic function on the intended network and compare its observed source IP against the reserved address (including after cold start/revision update). Only then share the verified IP with CEPT; wait for whitelist confirmation before UAT API calls. Redact tokens/personal data from test responses and obtain owner approval before sending externally. Do not release the IP during whitelisting; changing it requires re-whitelisting.

References: [Static outbound IP](https://docs.cloud.google.com/run/docs/configuring/static-outbound-ip), [Direct VPC subnet and limits](https://docs.cloud.google.com/run/docs/configuring/vpc-direct-vpc), [VPC access cost comparison](https://docs.cloud.google.com/run/docs/configuring/connecting-vpc).
