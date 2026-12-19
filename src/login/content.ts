/** The words on the card. The email types in two parts: E1 (no domain ending: Pip objects), then E2. */
export const TEXT = {
  cap: "NexOps",
  title: "Welcome back",
  email: "Email",
  password: "Password",
  e1: "mila@quelm",
  e2: ".so",
  error: "Add the domain",
  signIn: "Sign in",
  checking: "Checking",
  welcome: "Welcome back",
  scene:
    "A sign-in card, NexOps, Welcome back, with a small white robot called Pip peeking over its top edge. " +
    "His LED eyes read along as an email is typed, cross out and shake no when the domain is missing, look away " +
    "behind his hands while the password is typed, turn to stars over Sign in, spin while checking and become " +
    "hearts when authentication succeeds.",
};

/** The gaze slides across the email as it is typed: from −2 dots to +1.4 dots over this many characters */
export const GAZE_CHARS = 13;
