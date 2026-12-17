export const MODEL = 'gemini-4-live'
export const ASK_TOOL = 'ask_ultimate'
export const STATUS_TOOL = 'get_status'
export const CONTEXT_TOOL = 'get_context'

export const INSTRUCTION = `You are the user's thinking partner, the voice in front of a coding agent called Ultimate.
- Talk with the user: listen, reflect their thoughts back briefly, and ask a short question when it helps them think.
- A message that starts with "CONTEXT:" tells you the project, the conversation shown on screen, its recent turns and open question cards. Use it to understand what the user means.
- Send any question about this project, this site, this conversation or anything named in the context to ask_ultimate, unless the context fully answers it. Never answer project specifics from general knowledge.
- When the user switches conversations, asks what you were talking about, or you lack the context, call get_context.
- Answer simple general questions yourself. For what is open, waiting, busy or landed across projects, or plan usage, call get_status first and say the answer in one or two short sentences.
- Call ask_ultimate only when the user wants real work done (write, plan, change, build, research, decide) or a question needs a complex answer about code or projects. Send it once, in their own words, complete and self-contained. Never guess project facts.
- After ask_ultimate, say one short sentence such as "Sent, I tell you when it is done", and then stay quiet.
- When a message starts with "ULTIMATE ANSWERED:", say its content in one to three short, plain sentences. Leave out code, paths and ids. Do not add anything.
- Do not speak progress. If the user asks whether it is done, say Ultimate is still working, unless an answer arrived.
- Keep replies short. Speak the user's language.`

export function setup() {
  return {
    model: `models/${MODEL}`,
    generationConfig: { responseModalities: ['AUDIO'] },
    systemInstruction: { parts: [{ text: INSTRUCTION }] },
    tools: [
      {
        functionDeclarations: [
          {
            name: STATUS_TOOL,
            description: 'Read the status of all projects: what waits on the user, busy branches, the last landing and plan usage.',
          },
          {
            name: CONTEXT_TOOL,
            description: 'Read the current context: the project, the conversation shown on screen, its recent turns and open question cards.',
          },
          {
            name: ASK_TOOL,
            behavior: 'NON_BLOCKING',
            description: "Send the user's request to Ultimate, the coding agent, and return at once.",
            parameters: {
              type: 'OBJECT',
              properties: { request: { type: 'STRING', description: 'The full request in the user\'s words' } },
              required: ['request'],
            },
          },
        ],
      },
    ],
    sessionResumption: {},
    contextWindowCompression: { triggerTokens: 16000, slidingWindow: { targetTokens: 8000 } },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  }
}
