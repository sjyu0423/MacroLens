type SearchFoodsRequest = {
  q?: string
}

export async function POST(request: Request): Promise<Response> {
  const apiKey = process.env.CALORIE_API_KEY
  if (!apiKey) {
    return Response.json(
      { error: 'CALORIE_API_KEY is not configured on the server.' },
      { status: 500 },
    )
  }

  let body: SearchFoodsRequest
  try {
    body = (await request.json()) as SearchFoodsRequest
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  const q = String(body.q ?? '').trim()
  if (!q) {
    return Response.json({ error: 'Search query q is required.' }, { status: 400 })
  }

  try {
    const upstream = await fetch(
      `https://calorieapiadmin.com/api/v1/search/foods?q=${encodeURIComponent(q)}`,
      {
        headers: {
          'X-API-Key': apiKey,
        },
      },
    )

    const payload = await upstream.json()
    return Response.json(payload, { status: upstream.status })
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Food search request failed.'
    return Response.json({ error: message }, { status: 502 })
  }
}
