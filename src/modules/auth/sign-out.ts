import type { FirebaseClientConfig } from "./firebase-config";

/** Firebase's code is only needed to sign in and out: every page of the app carries this and brings the rest on the tap. */
export async function signOutFirebase(config?: FirebaseClientConfig): Promise<void> {
  const { signOutFirebaseUser } = await import("./firebase-client");
  await signOutFirebaseUser(config);
}
