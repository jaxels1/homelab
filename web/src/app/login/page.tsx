import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignIn } from "@/components/signin";
import { SESSION_COOKIE, authEnabled, readSession } from "@/server/session";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

/** Only same-site paths, so the sign-in page can't be used to bounce people elsewhere. */
const safeNext = (n: string | undefined) => (n && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/");

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next);
  if (!authEnabled() || readSession((await cookies()).get(SESSION_COOKIE)?.value)) redirect(next);
  return <SignIn node={process.env.STEROIDS_NODE_NAME} next={next} />;
}
