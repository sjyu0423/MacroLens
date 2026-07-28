type ChatMessage = {
  role: string
  content: unknown
}

type ParseFoodRequest = {
  messages?: ChatMessage[]
}

export async function POST(request: Request): Promise<Response> {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) {
    return Response.json(
      { error: 'OPENAI_API_KEY is not configured on the server.' },
      { status: 500 },
    )
  }

  let body: ParseFoodRequest
  try {
    body = (await request.json()) as ParseFoodRequest
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return Response.json(
      { error: 'A non-empty messages array is required.' },
      { status: 400 },
    )
  }

  try {
    const openaiResponse = await fetch(
      'https://api.openai.com/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          messages: body.messages,
        }),
      },
    )

    const payload = await openaiResponse.json()
    return Response.json(payload, { status: openaiResponse.status })
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'OpenAI request failed.'
    return Response.json({ error: message }, { status: 502 })
  }
}
