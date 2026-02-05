import { gateway } from "@ai-sdk/gateway";
import { openai } from "@ai-sdk/openai";
import {
  customProvider,
  extractReasoningMiddleware,
  wrapLanguageModel,
} from "ai";
import { isTestEnvironment } from "../constants";

const THINKING_SUFFIX_REGEX = /-thinking$/;

/** Map Gateway model IDs to OpenAI model IDs when using OPENAI_API_KEY (no Vercel card required). */
const GATEWAY_TO_OPENAI_MODEL: Record<string, string> = {
  "openai/gpt-4.1-mini": "gpt-4o-mini",
  "openai/gpt-5.2": "gpt-4o",
  "google/gemini-2.5-flash-lite": "gpt-4o-mini",
  "google/gemini-3-pro-preview": "gpt-4o",
  "anthropic/claude-haiku-4.5": "gpt-4o-mini",
  "anthropic/claude-sonnet-4.5": "gpt-4o",
  "anthropic/claude-opus-4.5": "gpt-4o",
  "xai/grok-4.1-fast-non-reasoning": "gpt-4o-mini",
};

const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";

function isOpenAIProvider(): boolean {
  return Boolean(process.env.OPENAI_API_KEY);
}

function gatewayModelToOpenAI(modelId: string): string {
  const openaiId = GATEWAY_TO_OPENAI_MODEL[modelId];
  if (openaiId) {
    return openaiId;
  }
  if (modelId.includes("reasoning") || modelId.endsWith("-thinking")) {
    return "gpt-4o";
  }
  return DEFAULT_OPENAI_MODEL;
}

export const myProvider = isTestEnvironment
  ? (() => {
      const {
        artifactModel,
        chatModel,
        reasoningModel,
        titleModel,
      } = require("./models.mock");
      return customProvider({
        languageModels: {
          "chat-model": chatModel,
          "chat-model-reasoning": reasoningModel,
          "title-model": titleModel,
          "artifact-model": artifactModel,
        },
      });
    })()
  : null;

export function getLanguageModel(modelId: string) {
  if (isTestEnvironment && myProvider) {
    return myProvider.languageModel(modelId);
  }

  if (isOpenAIProvider()) {
    const openaiModelId = gatewayModelToOpenAI(modelId);
    return openai(openaiModelId);
  }

  const isReasoningModel =
    modelId.includes("reasoning") || modelId.endsWith("-thinking");

  if (isReasoningModel) {
    const gatewayModelId = modelId.replace(THINKING_SUFFIX_REGEX, "");

    return wrapLanguageModel({
      model: gateway.languageModel(gatewayModelId),
      middleware: extractReasoningMiddleware({ tagName: "thinking" }),
    });
  }

  return gateway.languageModel(modelId);
}

export function getTitleModel() {
  if (isTestEnvironment && myProvider) {
    return myProvider.languageModel("title-model");
  }
  if (isOpenAIProvider()) {
    return openai(DEFAULT_OPENAI_MODEL);
  }
  return gateway.languageModel("google/gemini-2.5-flash-lite");
}

export function getArtifactModel() {
  if (isTestEnvironment && myProvider) {
    return myProvider.languageModel("artifact-model");
  }
  if (isOpenAIProvider()) {
    return openai(DEFAULT_OPENAI_MODEL);
  }
  return gateway.languageModel("anthropic/claude-haiku-4.5");
}
