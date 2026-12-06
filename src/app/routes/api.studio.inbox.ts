import { json, type ActionFunctionArgs } from "@remix-run/node";
import {
  getBlueskyNotifications,
  publishBlueskyPost,
  verifyStudioPin,
} from "../lib/studio.server";

export async function loader() {
  const notifications = await getBlueskyNotifications(20);
  return json({ ok: true, notifications });
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") {
    return json({ ok: false, message: "Method not allowed" }, { status: 405 });
  }

  try {
    const body = (await request.json()) as {
      pin?: string;
      text?: string;
      replyToUri?: string;
      replyToCid?: string;
    };

    if (!verifyStudioPin(body.pin ?? null)) {
      return json({ ok: false, message: "Unauthorized" }, { status: 401 });
    }

    if (!body.text?.trim()) {
      return json({ ok: false, message: "Teks balasan kosong" }, { status: 400 });
    }

    const result = await publishBlueskyPost({
      text: body.text.trim(),
      replyToUri: body.replyToUri,
      replyToCid: body.replyToCid,
    });

    return json({ ok: true, result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Server error";
    return json({ ok: false, message }, { status: 500 });
  }
}
