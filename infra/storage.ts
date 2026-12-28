import * as aws from "@pulumi/aws";

// Holds each SPA build (synced to the box on every deploy) and lets a
// rollback fall back to a previous version via bucket versioning.
export const spaBucket = new aws.s3.BucketV2(
  "spa-build",
  { tags: { Project: "coffee-shop-pos" } },
  { protect: true },
);

new aws.s3.BucketVersioningV2("spa-build-versioning", {
  bucket: spaBucket.id,
  versioningConfiguration: { status: "Enabled" },
});

new aws.s3.BucketPublicAccessBlock("spa-build-block-public", {
  bucket: spaBucket.id,
  blockPublicAcls: true,
  blockPublicPolicy: true,
  ignorePublicAcls: true,
  restrictPublicBuckets: true,
});

// Destination of deploy/backup-db.sh (infra/DEPLOYMENT.md §7).
export const backupsBucket = new aws.s3.BucketV2(
  "db-backups",
  { tags: { Project: "coffee-shop-pos" } },
  { protect: true },
);

// The server can write backups but not delete versions, so an overwritten
// backup stays recoverable.
new aws.s3.BucketVersioningV2("db-backups-versioning", {
  bucket: backupsBucket.id,
  versioningConfiguration: { status: "Enabled" },
});

new aws.s3.BucketLifecycleConfigurationV2("db-backups-lifecycle", {
  bucket: backupsBucket.id,
  rules: [
    {
      id: "expire-old-backups",
      status: "Enabled",
      expiration: { days: 30 },
      noncurrentVersionExpiration: { noncurrentDays: 7 },
    },
    {
      id: "remove-expired-delete-markers",
      status: "Enabled",
      expiration: { expiredObjectDeleteMarker: true },
    },
  ],
});

new aws.s3.BucketPublicAccessBlock("db-backups-block-public", {
  bucket: backupsBucket.id,
  blockPublicAcls: true,
  blockPublicPolicy: true,
  ignorePublicAcls: true,
  restrictPublicBuckets: true,
});
