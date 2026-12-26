import { createRequire } from "node:module";
import { test, before, after, beforeEach } from "node:test";
import fs from "node:fs";

const require = createRequire(import.meta.url);
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_user_1";
const BOB_UID = "bob_user_2";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

function makeValidProject(userId, overrides = {}) {
  const pastTs = new Date(Date.now() - 5000);
  const nowMs = Date.now();
  return {
    userId,
    name: "Kisah Pertamaku",
    createdAt: nowMs - 10000,
    updatedAt: nowMs,
    serverCreatedAt: pastTs,
    serverUpdatedAt: pastTs,
    rawStory: "Cerita inspiratif lintas perangkat.",
    splitConfig: { mode: "paragraph", maxChars: 160 },
    aspectRatio: "16:9",
    autoSubtitleEnabled: true,
    backgroundMusicMood: "sedih",
    backgroundMusicVolume: 0.22,
    collageCropMode: "auto",
    collageSensitivity: 60,
    collageGrid: { rows: 2, cols: 2, outerMarginPx: 0, gapPx: 0 },
    collageCutRects: [],
    cutPanels: [],
    scenes: [
      {
        id: "scene_1",
        order: 0,
        narrationText: "Adegan pembuka.",
        subtitleText: "Adegan pembuka.",
        durationSec: 4,
      },
    ],
    customVoices: [],
    defaultSubtitleStyle: { fontSize: 32, align: "center" },
    voicePreference: { rate: 1, pitch: 1 },
    ...overrides,
  };
}

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated user cannot read or write profiles or projects", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).get());
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).collection("projects").get());
  await assertFails(
    unauthDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("projects")
      .doc("proj_1")
      .set(makeValidProject(ALICE_UID))
  );
});

test("Owner can create, list, update, and delete own projects", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const pastTs = new Date(Date.now() - 5000);

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).set({
      userId: ALICE_UID,
      displayName: "Alice Studio",
      email: "alice@example.com",
      serverCreatedAt: pastTs,
      serverUpdatedAt: pastTs,
    })
  );

  // User list enumeration must remain blocked
  await assertFails(aliceDb.collection("users").get());

  const projRef = aliceDb.collection("users").doc(ALICE_UID).collection("projects").doc("proj_1");
  await assertSucceeds(projRef.set(makeValidProject(ALICE_UID)));
  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).collection("projects").get());

  await assertSucceeds(
    projRef.update({
      name: "Kisah Revisi Laptop",
      updatedAt: Date.now() + 50,
      serverUpdatedAt: new Date(Date.now() - 1000),
      collageBorderColorMode: "white",
      collageStrictBorderOnly: true,
      collageInsetPx: 2,
      collageCategories: [
        {
          id: "cat_a",
          name: "Kategori A",
          collageBlobId: "blob_a",
          collageFileName: "a.jpg",
          collageWidth: 1280,
          collageHeight: 720,
          panelCount: 10,
          createdAt: Date.now() - 2000,
        },
      ],
    })
  );

  // Invalid border mode must be rejected
  await assertFails(
    projRef.update({
      collageBorderColorMode: "rainbow",
    })
  );

  // Ghost/token field must be rejected
  await assertFails(
    projRef.update({
      youtubeAccessToken: "secret-leak",
    })
  );

  // Immutable createdAt mutation must be rejected
  await assertFails(
    projRef.update({
      createdAt: 123,
    })
  );

  // Future timestamp must be rejected
  await assertFails(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("projects")
      .doc("proj_future")
      .set(makeValidProject(ALICE_UID, { serverUpdatedAt: new Date(Date.now() + 60000) }))
  );

  await assertSucceeds(projRef.delete());
});

test("Cross-user access to profiles, projects, and media metadata is denied", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db
      .collection("users")
      .doc(BOB_UID)
      .collection("projects")
      .doc("bob_proj_1")
      .set(makeValidProject(BOB_UID));
  });

  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  await assertFails(aliceDb.collection("users").doc(BOB_UID).get());
  await assertFails(aliceDb.collection("users").doc(BOB_UID).collection("projects").get());
  await assertFails(
    aliceDb.collection("users").doc(BOB_UID).collection("projects").doc("bob_proj_1").get()
  );
  await assertFails(
    aliceDb
      .collection("users")
      .doc(BOB_UID)
      .collection("projects")
      .doc("bob_proj_1")
      .update({ name: "Hijacked" })
  );
});

test("Owner can write valid media metadata; mismatched storagePath is denied", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const mediaRef = aliceDb
    .collection("users")
    .doc(ALICE_UID)
    .collection("projects")
    .doc("proj_1")
    .collection("media")
    .doc("blob_1");

  await assertSucceeds(
    mediaRef.set({
      userId: ALICE_UID,
      kind: "scene_image",
      mimeType: "image/jpeg",
      name: "scene1.jpg",
      size: 20480,
      storagePath: `users/${ALICE_UID}/projects/proj_1/media/blob_1`,
      serverCreatedAt: new Date(Date.now() - 1000),
    })
  );

  await assertFails(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("projects")
      .doc("proj_1")
      .collection("media")
      .doc("blob_bad")
      .set({
        userId: ALICE_UID,
        kind: "scene_image",
        mimeType: "image/jpeg",
        name: "bad.jpg",
        size: 100,
        storagePath: `users/${BOB_UID}/projects/proj_1/media/blob_bad`,
        serverCreatedAt: new Date(Date.now() - 1000),
      })
  );
});
