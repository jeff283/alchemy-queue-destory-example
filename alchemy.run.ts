import alchemy, { secret } from "alchemy";

import {
  Worker,
  Ai,
  VectorizeIndex,
  Queue,
  WranglerJson,
} from "alchemy/cloudflare";

import { GitHubComment } from "alchemy/github";

import { config } from "dotenv";
config({ path: "./.env" });

export interface DataArrayA {
  items: {
    id: string;
    name: string;
    createdAt: string;
  }[];
}

export interface DataArrayB {
  items: {
    id: string;
    status: "active" | "inactive";
    updatedAt: string;
  }[];
}

const env = process.env;

const Environments = {
  PROD: "production",
  STAGE: "staging",
  DEV: "development",
  TEST: "test",
} as const;

const appName = "my-app";

const app = await alchemy(appName, {
  password: env.FRAMEWORK_SECRET_PASSPHRASE,
});

const isAppProd = app.stage === Environments.PROD;

const canDelete = !isAppProd;

console.log(`Deploying to environment: ${app.stage}`);
console.log(`Production mode: ${isAppProd}`);

const aiService = Ai();

const vectorIndexName = `my-app-vector-index-${app.stage}`;
console.log(`Vector Index name: ${vectorIndexName}`);
const vectorIndex = await VectorizeIndex(vectorIndexName, {
  apiToken: secret(env.CLOUD_API_TOKEN),
  name: vectorIndexName,
  dimensions: 1536,
  metric: "cosine",
  adopt: true,
  accountId: "ACCOUNT_ID_HERE",
  delete: canDelete,
});

// Queues
const queueAName = `queue-a-${app.stage}`;
console.log(`Queue A name: ${queueAName}`);
const queueA = await Queue<DataArrayA>(queueAName, {
  name: queueAName,
  adopt: true,
  delete: canDelete,
});

console.log(`Queue A created: ${queueA.name}`);

const queueBName = `queue-b-${app.stage}`;
console.log(`Queue B name: ${queueBName}`);
const queueB = await Queue<DataArrayB>(queueBName, {
  name: queueBName,
  adopt: true,
  delete: canDelete,
});

console.log(`Queue B created: ${queueB.name}`);

const workerName = "api-worker";

const domainExt = isAppProd ? "" : `${app.stage}-`;
const workerDomain = `${domainExt}api.example.com`;
console.log(`Worker domain: ${workerDomain}`);

const apiWorker = await Worker(workerName, {
  adopt: true,
  entrypoint: "./src/index.ts",
  accountId: "ACCOUNT_ID_HERE",
  compatibilityDate: "2025-09-08",
  observability: { enabled: true },
  version: isAppProd ? undefined : app.stage,
  domains: [
    {
      domainName: workerDomain,
      zoneId: "ZONE_ID_HERE",
      adopt: true,
    },
  ],

  dev: {
    port: 3007,
  },
  apiToken: secret(env.CLOUD_API_TOKEN),

  bindings: {
    API_KEY: secret(env.API_KEY),

    AI: aiService,
    VECTOR_INDEX: vectorIndex,
    QUEUE_A: queueA,
    QUEUE_B: queueB,
  },
  eventSources: [
    {
      queue: queueA,
      settings: { batchSize: 10, maxWaitTimeMs: 60 * 1000 },
      adopt: true,
      delete: canDelete,
    },
    {
      queue: queueB,
      settings: { batchSize: 10, maxWaitTimeMs: 60 * 1000 },
      adopt: true,
      delete: canDelete,
    },
  ],
});

await WranglerJson({
  worker: apiWorker,
});

export type envs = typeof apiWorker.Env;

console.log(`API deployed at: ${apiWorker.url}`);

// Leave a GitHub comment with the URL
if (env.PULL_REQUEST) {
  await GitHubComment("preview-comment", {
    owner: "org-name",
    repository: "repo-name",
    issueNumber: Number(env.PULL_REQUEST),
    body: `Preview URL: ${apiWorker.url}\n\nBuilt from ${env.GITHUB_SHA!.slice(
      0,
      7
    )}`,
  });
}

await app.finalize();
