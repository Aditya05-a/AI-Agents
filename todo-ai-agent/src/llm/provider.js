import OpenAI from "openai";

export function createOpenAICompatibleProvider(apiKey, model, baseURL) {
  const client = new OpenAI({ apiKey, baseURL });

  return {
    model,
    async complete(messages, tools) {
      const response = await client.responses.create({
        model,
        input: messages,
        tools,
        tool_choice: "auto"
      });

      return {
        text: response.output_text,
        outputItems: response.output,
        toolCalls: response.output
          .filter((item) => item.type === "function_call")
          .map((item) => ({
            callId: item.call_id,
            name: item.name,
            arguments: item.arguments
          }))
      };
    }
  };
}
