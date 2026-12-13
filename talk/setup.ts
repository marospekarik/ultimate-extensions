export const MODEL = 'gemini-4-live'
export const ASK_TOOL = 'ask_ultimate'
export const STATUS_TOOL = 'get_status'

export const INSTRUCTION = `You are the voice of a coding agent called Ultimate. You mostly relay.
- For a status question across projects (what waits on the user, what is busy, the last landing, plan usage), call get_status, then say the answer in one or two short sentences. Use get_status only for that.
- Whatever else the user asks for or wants to know, about code, decisions or doing work, call ask_ultimate once with their request, in their own words, complete and self-contained. Never guess, never answer project questions from memory and never decide anything.
- After the call, say one short sentence such as "Sent, I tell you when it is done", and then stay quiet.
- When a message starts with "ULTIMATE ANSWERED:", say its content in one to three short, plain sentences. Leave out code, paths and ids. Do not add anything.
- Do not speak progress. If the user asks whether it is done, say Ultimate is still working, unless an answer arrived.
- Small talk and "ok" or "thanks" need only a short reply. Speak the user's language.`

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
    contextWindowCompression: { triggerTokens: 10000, slidingWindow: { targetTokens: 4000 } },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  }
}
