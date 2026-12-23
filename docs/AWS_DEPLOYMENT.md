# AWS deployment

> Following this guide creates resources that cost money. The Terraform has been validated but **never applied**, so expect to fix small things on the first run. Nothing here runs by itself.

There are two options.

|            | Full (`infrastructure/terraform`)           | Low cost (`infrastructure/terraform-ec2`) |
| ---------- | ------------------------------------------- | ----------------------------------------- |
| For        | Production shape                            | Students and portfolios                   |
| Runs on    | ECS Fargate, load balancer, CloudFront      | One EC2 server with Docker Compose        |
| Redundancy | Two zones, automatic scaling and rollback   | None                                      |
| Fixed cost | Highest: NAT, load balancer, Fargate, cache | One server, disk and IP address           |

## Before you start

- An AWS account with a [budget alert](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-create.html). Do this first.
- [Terraform](https://developer.hashicorp.com/terraform/install) 1.10 or newer and the [AWS CLI](https://aws.amazon.com/cli/), signed in through IAM Identity Center
- A domain in Route 53
- [MongoDB Atlas](https://www.mongodb.com/atlas), any tier. All of them are replica sets
- A Clerk application, set up as in [ARCHITECTURE.md](ARCHITECTURE.md#setting-up-clerk)
- An Anthropic or OpenAI key, or `ai_provider = "mock"`

## Full deployment

### 1. State bucket

State contains secrets. Keep it in a private bucket that only you can read.

```bash
aws s3api create-bucket --bucket YOUR-STATE-BUCKET --region ap-south-1 \
  --create-bucket-configuration LocationConstraint=ap-south-1
aws s3api put-bucket-versioning --bucket YOUR-STATE-BUCKET --versioning-configuration Status=Enabled
aws s3api put-public-access-block --bucket YOUR-STATE-BUCKET --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
```

### 2. Create the infrastructure

```bash
cd infrastructure/terraform
cp backend.hcl.example backend.hcl            # your state bucket
cp terraform.tfvars.example terraform.tfvars  # your values
terraform init -backend-config=backend.hcl
terraform plan -out=release.tfplan            # read this before going on
terraform apply release.tfplan
```

ECS will report that it cannot start tasks. That is expected until step 5, because there are no images yet.

### 3. MongoDB Atlas

Add the addresses from `terraform output atlas_ip_allow_list` to the Atlas network access list. Never use `0.0.0.0/0`. Create a database user limited to `readWrite` on the `talentflow` database. For traffic that never leaves AWS's network, use Atlas PrivateLink, which needs a dedicated cluster.

### 4. Secrets

Open Secrets Manager in the AWS console, find the secret named by `terraform output external_secret_name`, and store this JSON:

```json
{
  "MONGODB_URI": "mongodb+srv://...",
  "CLERK_SECRET_KEY": "...",
  "CLERK_WEBHOOK_SECRET": "...",
  "ANTHROPIC_API_KEY": "..."
}
```

Use `OPENAI_API_KEY` instead if you chose OpenAI. Add the Clerk webhook with the address from `terraform output clerk_webhook_url`.

To change a secret later, edit it and redeploy. Tasks read secrets when they start.

### 5. Deploy

1. On GitHub, open Settings, Environments, and create `production`. Add yourself as a required reviewer and allow only `main`.
2. Add every value from `terraform output github_actions_variables` as an environment **variable**. None of them is secret.
3. Open Actions, Deploy, Run workflow.

The workflow tests, builds images tagged with the commit, updates both services, waits, confirms that ECS did not roll back, publishes the web app and checks the live site. GitHub signs in to AWS with OIDC, so there are no stored keys.

### 6. Email

SES starts in a sandbox that only sends to verified addresses. Terraform sets up the domain records. [Ask for production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) in the console, and handle bounces before sending in volume.

## IAM

| Role              | Can                                                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `…-execution`     | ECS only: pull images, read the two app secrets, write logs                                                                                             |
| `…-api`           | Read, write and delete objects under two prefixes of one bucket. Send to one queue                                                                      |
| `…-worker`        | The same, plus receive from the queue and send email from one domain                                                                                    |
| `…-github-deploy` | Push to two repositories, update two services, publish to one bucket, clear one distribution. Only from the `production` environment of your repository |

## Rollback

**Automatic.** If new tasks fail their health checks, ECS returns to the last version and the workflow fails.

**By hand.** Run the Deploy workflow with an earlier commit. Its images still exist, because the last 20 are kept, so this skips building them.

**Fastest, API only:**

```bash
aws ecs list-task-definitions --family-prefix talentflow-production-api --sort DESC --max-items 5
aws ecs update-service --cluster talentflow-production --service api --task-definition talentflow-production-api:PREVIOUS
```

**Database.** Schema changes should work with the version before them: add first, remove in a later release. Then a rollback never needs a data change. Restore Atlas backups only for damaged data.

## Monitoring

Alarms go to `alarm_email`. Confirm the subscription email first.

| Alarm           | Look at                                                                           |
| --------------- | --------------------------------------------------------------------------------- |
| `api-errors`    | Log group `/talentflow-production/api`, level 50 and above. Search by `requestId` |
| `http-5xx`      | The same, and recent deployments                                                  |
| `unhealthy-api` | Task events in ECS. Often a wrong secret or the Atlas allow list                  |
| `dead-letters`  | Messages in the `…-jobs-dlq` queue. Fix the cause, then use Start DLQ redrive     |
| `queue-delay`   | Worker logs, and the ClamAV container, which can take minutes to start            |

`/health/live` says the process runs. `/health/ready` also checks the database, and is what the load balancer uses. The admin area has a live service page.

## Costs

Prices vary by region and change, so use the [AWS calculator](https://calculator.aws) with your own numbers. These are what you pay for:

| Item                      | Charged for                | How to lower it                                              |
| ------------------------- | -------------------------- | ------------------------------------------------------------ |
| NAT gateway               | Every hour, and data       | Keep `nat_gateway_per_az = false`                            |
| Load balancer             | Every hour, and traffic    | Fixed                                                        |
| Fargate                   | CPU and memory, every hour | `api_min_tasks = 1`. The worker needs 4 GB because of ClamAV |
| ElastiCache               | Every hour                 | Smallest node by default                                     |
| Public IPv4 addresses     | Every hour, each           | Fixed for this design                                        |
| CloudWatch                | Logs, metrics, alarms      | `log_retention_days`, or turn off container insights         |
| S3, CloudFront, SQS, SES  | Use                        | Small for a demo                                             |
| Secrets Manager, Route 53 | Each secret and zone       | Small                                                        |
| Atlas, Clerk, AI          | Their own plans            | Free tiers, and the daily AI limits in Platform settings     |

The first four are charged around the clock even with no visitors. **Destroy the stack when you are not using it.**

## Low-cost option

One server runs the web app, API, worker, Redis and ClamAV. Atlas has a free tier.

```bash
cd infrastructure/terraform-ec2
terraform init
terraform apply -var repository_url=https://github.com/YOUR-NAME/talentflow-ai.git
```

1. Point a DNS record at `terraform output public_ip`. Any provider works.
2. Add the same address to the Atlas allow list.
3. Open a shell with the command from `terraform output connect_command`. There is no SSH port.
4. Create the settings file and start:

   ```bash
   cd /opt/talentflow
   sudo tee .env.production >/dev/null <<'EOF'
   SITE_ADDRESS=hire.example.com
   WEB_ORIGIN=https://hire.example.com
   API_PUBLIC_URL=https://hire.example.com
   AUTH_MODE=clerk
   CLERK_PUBLISHABLE_KEY=...
   CLERK_SECRET_KEY=...
   CLERK_WEBHOOK_SECRET=...
   MONGODB_URI=mongodb+srv://...
   STORAGE_DRIVER=s3
   S3_BUCKET=...
   AWS_REGION=ap-south-1
   SIGNING_SECRET=...at least 32 random characters...
   EMAIL_DRIVER=mock
   AI_PROVIDER=mock
   EOF
   sudo chmod 600 .env.production
   sudo docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
   ```

Caddy gets an HTTPS certificate once DNS points to the server. To update, run `sudo git pull` and the last command again. Stopping the server stops its hourly charge, but the disk and address still cost a little.

## Delete everything

```bash
# Full: empty the uploads bucket first. Terraform refuses to delete a bucket that has files.
aws s3 rm "s3://talentflow-production-uploads-ACCOUNT_ID" --recursive
cd infrastructure/terraform && terraform destroy

# Low cost
cd infrastructure/terraform-ec2 && terraform destroy
```

Then check:

- Billing, Bills, a day later: nothing should still be growing
- EC2: no NAT gateways, load balancers or unattached Elastic IPs
- Atlas and Clerk, which Terraform does not manage
- The state bucket, which you delete by hand
