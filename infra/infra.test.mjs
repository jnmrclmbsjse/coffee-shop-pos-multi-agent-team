// Builds the whole program with Pulumi's mocks, so nothing reaches AWS.
// Run with `npm test`, which compiles the program first.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const pulumi = require("@pulumi/pulumi");
const compiled = `${import.meta.dirname}/node_modules/.infra-test/`;
const SECRET = "test-only-secret";

const readStack = (stack) => Object.fromEntries(
  [...readFileSync(`${import.meta.dirname}/Pulumi.${stack}.yaml`, "utf8")
    .matchAll(/^ {2}((?:aws|coffee-shop-pos):\w+): "?([^"\n]*)"?$/gm)]
    .map(([, key, value]) => [key, value]),
);
const stackConfig = readStack("prod");

/** Runs the program and returns its resources by name, with inputs and options. */
async function build(originVerify, config = stackConfig) {
  if (originVerify === undefined) delete process.env.ORIGIN_VERIFY;
  else process.env.ORIGIN_VERIFY = originVerify;
  const resources = {};
  const options = {};
  await pulumi.runtime.setMocks(
    {
      newResource({ name, type, inputs }) {
        resources[name] = { type, inputs };
        const outputs = { ...inputs, arn: `arn:${name}`, publicDns: "server.example" };
        if (type === "aws:acm/certificate:Certificate") {
          outputs.domainValidationOptions = [
            { domainName: inputs.domainName, resourceRecordName: "n", resourceRecordType: "CNAME", resourceRecordValue: "v" },
          ];
        }
        return { id: `${name}-id`, state: outputs };
      },
      call({ token, inputs }) {
        if (token.includes("getSubnets")) return { ids: ["subnet-1"] };
        if (token.includes("getCertificate")) return { certificates: [{ sha1Fingerprint: "0".repeat(40) }] };
        if (token.includes("getParameter")) {
          assert.equal(inputs.name, "/coffee-shop-pos/prod/ORIGIN_VERIFY_SECRET");
          return { ...inputs, value: SECRET };
        }
        return { ...inputs, id: "lookup-id" };
      },
    },
    "coffee-shop-pos-infra",
    "prod",
  );
  pulumi.runtime.setAllConfig(config);
  for (const file of Object.keys(require.cache)) {
    if (file.startsWith(compiled)) delete require.cache[file];
  }
  await pulumi.runtime.runInPulumiStack(async () => {
    pulumi.runtime.registerStackTransformation(({ name, opts }) => {
      options[name] = opts;
      return undefined;
    });
    return { ...require(`${compiled}index.js`) };
  });
  return { resources, options };
}

const statements = (resource) => JSON.parse(resource.inputs.policy).Statement;

test("the server, its address and the buckets are kept", async () => {
  const { resources, options } = await build();
  for (const name of ["app-instance", "app-eip", "spa-build", "db-backups"]) {
    assert.equal(options[name].protect, true, name);
  }
  assert.deepEqual(options["app-instance"].ignoreChanges, ["subnetId"]);
  const server = resources["app-instance"].inputs;
  assert.equal(server.disableApiTermination, true);
  assert.equal(server.rootBlockDevice.deleteOnTermination, false);
  // A change here would replace the server.
  assert.deepEqual(Object.keys(server.rootBlockDevice).sort(), ["deleteOnTermination", "volumeSize", "volumeType"]);
  assert.equal(resources["ebs-encryption-by-default"].inputs.enabled, true);
});

test("the server's metadata options", async () => {
  const { resources } = await build();
  assert.deepEqual(resources["app-instance"].inputs.metadataOptions, {
    httpEndpoint: "enabled",
    httpTokens: "required",
    httpPutResponseHopLimit: 1,
  });
});

/** Answers one of the statements that the body-size rule uses. */
function matches(statement, request) {
  const [[kind, value]] = Object.entries(statement);
  switch (kind) {
    case "andStatement":
      return value.statements.every((inner) => matches(inner, request));
    case "notStatement":
      return !matches(value.statements[0], request);
    case "labelMatchStatement":
      return request.labels.includes(value.key);
    case "byteMatchStatement":
      assert.equal(value.positionalConstraint, "EXACTLY");
      return request[Object.keys(value.fieldToMatch)[0]] === value.searchString;
    default:
      throw new Error(`Unknown statement: ${kind}`);
  }
}

test("the firewall lets only a stock count have a large body", async () => {
  const { resources } = await build();
  const { rules } = resources["cloudfront-waf"].inputs;
  const common = rules.find(({ name }) => name === "aws-managed-common");
  const size = rules.find(({ name }) => name === "body-size");
  const labels = ["awswaf:managed:aws:core-rule-set:SizeRestrictions_Body"];
  const count = { method: "POST", uriPath: "/api/inventory/counts" };
  assert.deepEqual(size.action, { block: {} });
  assert.equal(matches(size.statement, { ...count, labels }), false);
  for (const other of [
    { ...count, method: "PUT" },
    { ...count, uriPath: "/api/inventory/counts/closing-sheet" },
    { ...count, uriPath: "/api/orders" },
    { ...count, uriPath: "/" },
  ]) {
    assert.equal(matches(size.statement, { ...other, labels }), true, JSON.stringify(other));
    assert.equal(matches(size.statement, { ...other, labels: [] }), false, JSON.stringify(other));
  }
  // A label only reaches the rules that run later.
  assert.ok(size.priority > common.priority);
  assert.equal(new Set(rules.map(({ priority }) => priority)).size, rules.length);
  assert.deepEqual(common.statement.managedRuleGroupStatement.ruleActionOverrides, [
    { name: "SizeRestrictions_BODY", actionToUse: { count: {} } },
  ]);
  assert.deepEqual(common.overrideAction, { none: {} });
});

test("the deploy role runs commands and reads no parameters", async () => {
  const { resources } = await build();
  const actions = statements(resources["github-deploy-policy"]).flatMap(({ Action }) => Action);
  assert.deepEqual(actions.filter((action) => action.startsWith("ssm:GetParameter")), []);
  assert.ok(actions.includes("ssm:SendCommand"));
});

const readableByInfra = (resources) =>
  statements(resources["github-infra-policy"])
    .filter(({ Action }) => [Action].flat().includes("ssm:GetParameter"))
    .map(({ Resource }) => Resource)
    .filter((resource) => resource.includes("/prod/"));

test("CloudFront sends the header only when ORIGIN_VERIFY says so", async () => {
  for (const setting of [undefined, "", "no-header", "allow-read"]) {
    const { resources } = await build(setting);
    assert.equal(resources["app-distribution"].inputs.origins[0].customHeaders, undefined);
  }
  process.env.ORIGIN_VERIFY = "true";
  delete require.cache[`${compiled}config.js`];
  assert.throws(() => require(`${compiled}config.js`), /ORIGIN_VERIFY must be/);
});

test("the Infra role may read the secret only when ORIGIN_VERIFY is set", async () => {
  for (const setting of [undefined, "", "no-header"]) {
    const { resources } = await build(setting);
    assert.deepEqual(readableByInfra(resources), []);
  }
  const { resources } = await build("allow-read");
  assert.deepEqual(readableByInfra(resources), [
    "arn:aws:ssm:*:*:parameter/coffee-shop-pos/prod/ORIGIN_VERIFY_SECRET",
  ]);
});

test("CloudFront sends the secret, and the Infra role may read only that one", async () => {
  const { resources } = await build("send-header");
  const { origins } = resources["app-distribution"].inputs;
  assert.ok(JSON.stringify(origins).includes(SECRET));
  assert.ok(JSON.stringify(origins).includes("X-Origin-Verify"));
  assert.deepEqual(readableByInfra(resources), [
    "arn:aws:ssm:*:*:parameter/coffee-shop-pos/prod/ORIGIN_VERIFY_SECRET",
  ]);
});

const DOMAIN = stackConfig["coffee-shop-pos:customDomain"];
const distributionWith = async (attach, claim) => {
  const { resources } = await build(undefined, {
    ...readStack("prod-2"),
    "coffee-shop-pos:attachCustomDomain": attach,
    "coffee-shop-pos:claimCustomDomain": claim,
  });
  return resources["app-distribution"].inputs;
};

test("the first account keeps its domain and certificate", async () => {
  const { resources } = await build();
  const { aliases, viewerCertificate } = resources["app-distribution"].inputs;
  assert.deepEqual(aliases, [DOMAIN]);
  assert.ok(viewerCertificate.acmCertificateArn);
});

test("the second account differs from the first only in the domain settings", () => {
  const second = readStack("prod-2");
  delete second["coffee-shop-pos:attachCustomDomain"];
  delete second["coffee-shop-pos:claimCustomDomain"];
  assert.deepEqual(second, stackConfig);
});

test("a second account claims the domain only as the last step", async () => {
  for (const claim of ["false", "true"]) {
    const start = await distributionWith("false", claim);
    assert.deepEqual(start.aliases, []);
    assert.equal(start.viewerCertificate.cloudfrontDefaultCertificate, true);
  }

  const ready = await distributionWith("true", "false");
  assert.deepEqual(ready.aliases, []);
  assert.ok(ready.viewerCertificate.acmCertificateArn);

  const moved = await distributionWith("true", "true");
  assert.deepEqual(moved.aliases, [DOMAIN]);
  assert.deepEqual(moved.viewerCertificate, ready.viewerCertificate);
});
