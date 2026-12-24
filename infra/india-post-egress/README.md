# WELLWITH OS — India Post static egress infrastructure

This Terraform stack provisions isolated networking for the India Post UAT integration in project `wellwithosnew`, region `asia-south1`.

It creates:

- A dedicated custom VPC network.
- A dedicated `/28` subnet for a Serverless VPC Access connector.
- A Serverless VPC Access connector for only the India Post Cloud Functions.
- A reserved regional external IPv4 address.
- A Cloud Router and manual Cloud NAT using that reserved address.

The design deliberately does **not** attach existing POS, HR, WhatsApp, customer-store, or other production functions to the connector. The connector is to be attached only to the new India Post functions with egress set to `ALL_TRAFFIC`. This ensures the allowlisted IP applies to the India Post integration without changing unrelated function networking.

## Prerequisites

- Access to project `wellwithosnew` with permission to enable APIs and create VPC, subnet, VPC connector, address, Cloud Router, and Cloud NAT resources.
- Terraform >= 1.5 and Google Cloud authentication configured for the target project.
- Billing enabled. VPC connector and Cloud NAT resources incur charges while provisioned.

## Plan and apply

Run from this directory:

```sh
terraform init
terraform plan -out=tfplan
terraform apply tfplan
```

Review the plan carefully before applying. The configuration enables the Compute Engine and Serverless VPC Access APIs and creates new resources; it does not delete or modify existing application resources.

After apply, retrieve the IP:

```sh
terraform output -raw static_egress_ip
```

Do **not** send this IP to CEPT yet. It is only a reserved address until a deployed India Post function is attached to the connector and outbound routing is verified.

## Attach only India Post functions

For Firebase Functions v2 (Gen 2), configure each India Post function with:

```ts
{
  region: "asia-south1",
  vpcConnector: "projects/wellwithosnew/locations/asia-south1/connectors/ww-india-post",
  vpcConnectorEgressSettings: "ALL_TRAFFIC"
}
```

Do not apply these options globally to existing functions. The functions SDK deploy must preserve each function's existing memory, timeout, concurrency, secrets, invoker, and other runtime settings.

## Verify before sending to CEPT

1. Deploy a minimal authenticated diagnostic function using the connector; do not expose an unauthenticated public IP-echo endpoint.
2. Have that function make an HTTPS request to a trusted IP-echo service and return only the observed source IP to an authorised operator.
3. Confirm the observed source IP exactly matches `terraform output -raw static_egress_ip`.
4. Repeat after a function cold start/revision restart.
5. Only then send the verified address to CEPT for whitelisting.

## Operational safeguards

- Keep Terraform state out of Git. Use an access-controlled remote state backend before team/production use; the initial local state is sensitive operational metadata.
- Do not commit UAT credentials, access tokens, customer data, or state files.
- Do not attach unrelated production functions to this connector.
- Do not make UAT API calls until CEPT confirms IP whitelisting.
- Do not destroy the reserved address after CEPT whitelists it; changing it requires re-whitelisting.
- Review Google Cloud networking charges before apply. The connector minimum is two instances; the configuration caps it at three.
