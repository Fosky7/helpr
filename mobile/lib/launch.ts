/**
 * Once-per-launch welcome bookkeeping.
 *
 * The app is allowed to show the welcome front door one time per cold launch
 * when nobody is signed in. As soon as the visitor makes a choice (signs in,
 * creates an account, or picks "Browse bills first") we remember it for the
 * rest of this launch so the welcome screen never pushes itself in again.
 */
let welcomeHandled = false;

/** True once the welcome front door has been answered during this launch. */
export function wasWelcomeHandled(): boolean {
  return welcomeHandled;
}

/** Record that the welcome front door has been answered for this launch. */
export function markWelcomeHandled(): void {
  welcomeHandled = true;
}
