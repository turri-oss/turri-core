import type { ContextEvent, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { formatPrompt } from "../prompts/index.ts";
import { framedForModel, IMAGE_RETRY_MESSAGE } from "./chat-entries.ts";

type Message = ContextEvent["messages"][number];
type Model = { provider: string; id: string };

// Only a capability rejection, never a corrupt or oversized image, throttling or an unrelated validation error.
function rejected(message: Message, model: Model): boolean {
  return (
    message.role === "assistant" &&
    message.provider === model.provider &&
    message.model === model.id &&
    message.stopReason === "error" &&
    /\b(?:does(?:n't| not) support (?:the )?image(?:s| input| field)|image(?:s| input) (?:is|are) not supported)\b/i.test(message.errorMessage ?? "")
  );
}

function hasImage(message: Message): boolean {
  return (
    (message.role === "user" || message.role === "toolResult" || message.role === "custom") &&
    Array.isArray(message.content) &&
    message.content.some((part) => part.type === "image")
  );
}

function withoutImages(message: Message): Message {
  if (message.role !== "user" && message.role !== "toolResult" && message.role !== "custom") return message;
  if (!Array.isArray(message.content)) return message;
  return {
    ...message,
    content: message.content.map((part) => (part.type === "image" ? { type: "text" as const, text: formatPrompt("chat/image-omitted") } : part)),
  };
}

/** Change only the outbound view. A model switch can use the original images, even after reopening the chat. */
export function registerChatImages(pi: ExtensionAPI, warn: (text: string) => void): void {
  let sentImages: Model | undefined;
  const warned = new Set<string>();
  function explain(model: Model) {
    const name = `${model.provider}/${model.id}`;
    if (warned.has(name)) return;
    warned.add(name);
    warn(`${name} cannot accept images in this chat. Continuing with text only. Switch to a model that accepts images to use the originals.`);
  }
  pi.on("context", (event, ctx) => {
    const model = ctx.model;
    sentImages = undefined;
    // The retry instruction is for that request alone, especially when switching to a vision model later.
    const messages = framedForModel(
      event.messages.filter((message, index) => message.role !== "custom" || message.customType !== IMAGE_RETRY_MESSAGE || index === event.messages.length - 1),
    );
    if (!model || !messages.some(hasImage)) return { messages };
    if (model.input?.includes("image") === false || messages.some((message) => rejected(message, model))) {
      explain(model);
      return { messages: messages.map(withoutImages) };
    }
    sentImages = model;
    return { messages };
  });
  pi.on("agent_before_settle", (event, ctx) => {
    const last = event.context.contextMessages.at(-1);
    const model = sentImages;
    sentImages = undefined;
    if (event.outcome !== "error" || !last || !model || !rejected(last, model)) return;
    if (ctx.model?.provider !== model.provider || ctx.model.id !== model.id) return;
    explain(model);
    return {
      continue: true,
      entries: [
        {
          type: "custom_message",
          customType: IMAGE_RETRY_MESSAGE,
          content: formatPrompt("chat/image-retry"),
          display: false,
          details: { provider: model.provider, model: model.id },
        },
      ],
    };
  });
}
