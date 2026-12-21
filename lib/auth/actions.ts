"use server";

import type { AuthError, SupabaseClient } from "@supabase/supabase-js";

import { getSiteOrigin } from "@/lib/auth/origin";
import type {
  EmailActionResult,
  SignInResult,
  SignOutResult,
  SignUpResult,
  UpdatePasswordResult,
  UsernameCheckResult,
} from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import {
  hasErrors,
  normalizeDisplayName,
  normalizeEmail,
  normalizeUsername,
  type EmailInput,
  type ResetPasswordInput,
  type SignInInput,
  type SignUpInput,
  validateEmailInput,
  validateResetPassword,
  validateSignIn,
  validateSignUp,
  validateUsername,
} from "@/lib/validation";

/** Every action below re-validates its input on the server. */

function isRateLimited(error: AuthError): boolean {
  return (
    error.status === 429 ||
    error.code === "over_request_rate_limit" ||
    error.code === "over_email_send_rate_limit" ||
    error.code === "over_sms_send_rate_limit"
  );
}

/**
 * Supabase's built-in SMTP only delivers to project team addresses ("Email
 * address not authorized") and sender failures surface as "Error sending ...
 * email". Either way the message never left Supabase, so it is reported as a
 * delivery problem rather than as an invalid field or a taken username.
 */
function isEmailSendFailure(error: AuthError): boolean {
  const message = error.message ?? "";
  return (
    error.code === "email_address_not_authorized" ||
    /error sending .*email|email address not authorized/i.test(message)
  );
}

/** Reads from public.profiles through the is_username_available() RPC. */
async function checkUsernameWithDatabase(
  supabase: SupabaseClient,
  username: string,
): Promise<boolean | null> {
  const { data, error } = await supabase.rpc("is_username_available", { candidate: username });
  if (error || typeof data !== "boolean") return null;
  return data;
}

/* -------------------------------------------------------------------------- */
/* Sign up                                                                    */
/* -------------------------------------------------------------------------- */

export async function signUpAction(input: SignUpInput): Promise<SignUpResult> {
  const fieldErrors = validateSignUp(input);
  if (hasErrors(fieldErrors)) return { ok: false, fieldErrors };

  const email = normalizeEmail(input.email);
  const username = normalizeUsername(input.username);
  const displayName = normalizeDisplayName(input.displayName);

  try {
    const supabase = await createClient();

    // Server-side re-check: never trust that the live check in the form ran.
    const available = await checkUsernameWithDatabase(supabase, username);
    if (available === null) return { ok: false, formError: "errors.generic" };
    if (!available) return { ok: false, fieldErrors: { username: "errors.usernameTaken" } };

    const origin = await getSiteOrigin();
    const { data, error } = await supabase.auth.signUp({
      email,
      password: input.password,
      options: {
        // The database trigger copies these into public.profiles.
        data: { username, display_name: displayName },
        emailRedirectTo: `${origin}/auth/confirm`,
      },
    });

    if (error) {
      if (isRateLimited(error)) return { ok: false, formError: "errors.rateLimited" };
      if (isEmailSendFailure(error)) return { ok: false, formError: "errors.emailSendFailed" };

      if (error.code === "user_already_exists" || error.code === "email_exists") {
        return { ok: false, fieldErrors: { email: "errors.emailInUse" } };
      }
      if (error.code === "weak_password") {
        return { ok: false, fieldErrors: { password: "errors.passwordWeak" } };
      }
      if (error.code === "email_address_invalid" || error.code === "validation_failed") {
        return { ok: false, fieldErrors: { email: "errors.emailInvalid" } };
      }
      // A database error from signUp comes from the handle_new_user trigger
      // rejecting the insert — practically always because the username was
      // claimed between the check above and this call. Other 5xx responses
      // (e.g. the email provider being down) stay generic.
      if (/database error|duplicate key|profiles_username/i.test(error.message ?? "")) {
        return { ok: false, fieldErrors: { username: "errors.usernameTaken" } };
      }
      return { ok: false, formError: "errors.generic" };
    }

    // With email confirmation on, Supabase hides duplicate accounts by
    // returning a placeholder user with no identities.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return { ok: false, fieldErrors: { email: "errors.emailInUse" } };
    }

    return { ok: true, needsEmailConfirmation: !data.session };
  } catch {
    return { ok: false, formError: "errors.generic" };
  }
}

/* -------------------------------------------------------------------------- */
/* Log in / log out                                                           */
/* -------------------------------------------------------------------------- */

export async function signInAction(input: SignInInput): Promise<SignInResult> {
  const fieldErrors = validateSignIn(input);
  if (hasErrors(fieldErrors)) return { ok: false, fieldErrors };

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword({
      email: normalizeEmail(input.email),
      password: input.password,
    });

    if (error) {
      if (error.code === "email_not_confirmed") {
        return { ok: false, formError: "errors.emailNotConfirmed" };
      }
      if (isRateLimited(error)) {
        return { ok: false, formError: "errors.rateLimited" };
      }
      // Never reveal whether the email or the password was the problem.
      return { ok: false, formError: "errors.invalidCredentials" };
    }

    return { ok: true };
  } catch {
    return { ok: false, formError: "errors.generic" };
  }
}

export async function signOutAction(): Promise<SignOutResult> {
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signOut();
    if (error) return { ok: false, formError: "errors.generic" };
    return { ok: true };
  } catch {
    return { ok: false, formError: "errors.generic" };
  }
}

/* -------------------------------------------------------------------------- */
/* Email verification                                                         */
/* -------------------------------------------------------------------------- */

export async function resendVerificationAction(input: EmailInput): Promise<EmailActionResult> {
  const fieldErrors = validateEmailInput(input);
  if (hasErrors(fieldErrors)) return { ok: false, fieldErrors };

  try {
    const supabase = await createClient();
    const origin = await getSiteOrigin();
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: normalizeEmail(input.email),
      options: { emailRedirectTo: `${origin}/auth/confirm` },
    });

    if (error) {
      if (isRateLimited(error)) return { ok: false, formError: "errors.rateLimited" };
      if (isEmailSendFailure(error)) return { ok: false, formError: "errors.emailSendFailed" };
    }

    // Any other outcome is reported as success so the screen can't be used
    // to probe which email addresses have accounts.
    return { ok: true };
  } catch {
    return { ok: false, formError: "errors.generic" };
  }
}

/* -------------------------------------------------------------------------- */
/* Password reset                                                             */
/* -------------------------------------------------------------------------- */

export async function requestPasswordResetAction(input: EmailInput): Promise<EmailActionResult> {
  const fieldErrors = validateEmailInput(input);
  if (hasErrors(fieldErrors)) return { ok: false, fieldErrors };

  try {
    const supabase = await createClient();
    const origin = await getSiteOrigin();
    const { error } = await supabase.auth.resetPasswordForEmail(normalizeEmail(input.email), {
      redirectTo: `${origin}/auth/recovery`,
    });

    if (error) {
      if (isRateLimited(error)) return { ok: false, formError: "errors.rateLimited" };
      if (isEmailSendFailure(error)) return { ok: false, formError: "errors.emailSendFailed" };
      return { ok: false, formError: "errors.generic" };
    }

    // The screen shows the same neutral success message whether or not an
    // account exists for this address.
    return { ok: true };
  } catch {
    return { ok: false, formError: "errors.generic" };
  }
}

export async function updatePasswordAction(input: ResetPasswordInput): Promise<UpdatePasswordResult> {
  const fieldErrors = validateResetPassword(input);
  if (hasErrors(fieldErrors)) return { ok: false, fieldErrors };

  try {
    const supabase = await createClient();

    // The recovery link (or a normal login) must have produced a real session.
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError || !user) return { ok: false, formError: "errors.sessionExpired" };

    const { error } = await supabase.auth.updateUser({ password: input.password });

    if (error) {
      if (error.code === "weak_password") {
        return { ok: false, fieldErrors: { password: "errors.passwordWeak" } };
      }
      if (error.code === "same_password") {
        return { ok: false, fieldErrors: { password: "errors.passwordSame" } };
      }
      if (isRateLimited(error)) return { ok: false, formError: "errors.rateLimited" };
      if (error.code === "validation_failed") {
        return { ok: false, fieldErrors: { password: "errors.passwordWeak" } };
      }
      // A normal signed-in session cannot change the password without the
      // current one; only a recovery link session may. Send them to request a
      // fresh reset link instead.
      if (
        error.code === "current_password_required" ||
        error.code === "reauthentication_needed" ||
        error.code === "reauth_nonce_missing"
      ) {
        return { ok: false, formError: "errors.sessionExpired" };
      }
      return { ok: false, formError: "errors.generic" };
    }

    // Keep this device signed in, but revoke every other session so a leaked
    // session cannot survive a password reset.
    try {
      await supabase.auth.signOut({ scope: "others" });
    } catch {
      // The password is already changed; failing to enumerate other sessions
      // must not make the user think the reset failed.
    }

    return { ok: true };
  } catch {
    return { ok: false, formError: "errors.generic" };
  }
}

/* -------------------------------------------------------------------------- */
/* Live username availability                                                 */
/* -------------------------------------------------------------------------- */

export async function checkUsernameAction(input: { username: string }): Promise<UsernameCheckResult> {
  const invalid = validateUsername(input?.username);
  if (invalid) return { ok: false, error: invalid };

  const username = normalizeUsername(input.username);

  try {
    const supabase = await createClient();
    const available = await checkUsernameWithDatabase(supabase, username);
    if (available === null) return { ok: false, error: "errors.usernameCheckFailed" };
    return { ok: true, available };
  } catch {
    return { ok: false, error: "errors.usernameCheckFailed" };
  }
}
