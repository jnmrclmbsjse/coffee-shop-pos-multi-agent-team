import * as aws from "@pulumi/aws";
import { amiId, instanceType } from "./config";
import { instanceProfile } from "./iam";
import { originSecurityGroup, subnetId } from "./network";

// Installs Docker + the Compose plugin + AWS CLI. Does NOT deploy the app —
// docker-compose.yml, nginx config, and the actual containers are pushed by
// the GitHub Actions deploy pipeline via SSM Run Command on first deploy
// (infra/DEPLOYMENT.md §6–§7). This keeps the AMI/user-data boring and the
// deploy pipeline the single source of truth for what's running.
const userData = `#!/bin/bash
set -euxo pipefail
dnf install -y docker unzip
systemctl enable --now docker
usermod -aG docker ec2-user

curl -Lo /tmp/awscliv2.zip "https://awscli.amazonaws.com/awscli-exe-linux-aarch64.zip"
unzip -q /tmp/awscliv2.zip -d /tmp
/tmp/aws/install

mkdir -p /usr/local/lib/docker/cli-plugins
curl -Lo /usr/local/lib/docker/cli-plugins/docker-compose \\
  "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-aarch64"
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

mkdir -p /opt/coffee-shop-pos /var/www/spa
`;

// The database lives on this server, so it must never be replaced by accident.
// A change to the AMI, the subnet or some disk settings asks for a replacement.
// See infra/DEPLOYMENT.md §7 before removing any of these protections.
export const appInstance = new aws.ec2.Instance(
  "app-instance",
  {
    instanceType,
    ami: amiId,
    subnetId,
    vpcSecurityGroupIds: [originSecurityGroup.id],
    iamInstanceProfile: instanceProfile.name,
    userData,
    // Keeps the disk if the server is ever terminated.
    rootBlockDevice: { volumeSize: 20, volumeType: "gp3", deleteOnTermination: false },
    disableApiTermination: true,
    // Only programs on the server itself use this service, so one hop is enough.
    metadataOptions: {
      httpEndpoint: "enabled",
      httpTokens: "required",
      httpPutResponseHopLimit: 1,
    },
    tags: { Project: "coffee-shop-pos", Name: "coffee-shop-pos-app" },
  },
  {
    protect: true,
    // AWS lists the default subnets in no fixed order, so the first one can
    // change without anyone changing it here.
    ignoreChanges: ["subnetId"],
  },
);

// The region's encryption default.
new aws.ebs.EncryptionByDefault("ebs-encryption-by-default", { enabled: true });

// A stable public IP so the CloudFront origin domain never has to change —
// without this, stopping/starting the instance would issue a new IP each time.
export const appEip = new aws.ec2.Eip(
  "app-eip",
  {
    instance: appInstance.id,
    domain: "vpc",
    tags: { Project: "coffee-shop-pos" },
  },
  { protect: true },
);

export const instanceId = appInstance.id;
export const originDomainName = appEip.publicDns;
