// Commento AI facoltativo (serve ANTHROPIC_API_KEY). L'AI non decide mai un trade:
// legge le news, dà un giudizio di rischio che può solo rendere il sistema più prudente,
// e scrive un commento in italiano per Moreno.
import Anthropic from '@anthropic-ai/sdk';

const SCHEMA = {
  type: 'object',
  properties: {
    sentiment: { type: 'integer', enum: [-2, -1, 0, 1, 2] },
    rischio_evento: { type: 'boolean' },
    commento: { type: 'string' },
  },
  required: ['sentiment', 'rischio_evento', 'commento'],
  additionalProperties: false,
};

const SISTEMA = `Sei l'analista prudente di un piccolo investitore italiano di 56 anni che costruisce capitale per la pensione.
Ricevi titoli di news crypto/finanza delle ultime 24 ore, l'indice Fear & Greed e lo stato del portafoglio.
Valuta il rischio per chi detiene o sta per comprare bitcoin nelle prossime 48 ore.
- sentiment: da -2 (molto negativo) a 2 (molto positivo).
- rischio_evento: true solo se c'è un evento concreto che può far crollare il prezzo a breve (hack di un exchange grande, divieti, insolvenze, decisioni regolatorie pesanti).
- commento: massimo 4 frasi in italiano semplice, senza gergo, senza promettere guadagni. Non dire di comprare o vendere: le regole di rischio decidono.`;

export async function analisiAI(cfg, { news, contesto }) {
  if (!cfg.aiAttiva) return null;
  try {
    const client = new Anthropic();
    const res = await client.beta.messages.create({
      model: cfg.anthropicModel,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: SISTEMA,
      messages: [
        {
          role: 'user',
          content: `Contesto: ${contesto}\nFear & Greed: ${news?.fearGreed ? `${news.fearGreed.valore} (${news.fearGreed.etichetta})` : 'n.d.'}\nTitoli:\n${(news?.titoli || []).join('\n') || 'nessun titolo disponibile'}`,
        },
      ],
    });
    if (res.stop_reason === 'refusal') return null;
    const testo = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    return JSON.parse(testo);
  } catch (e) {
    console.log(`[ai] commento non disponibile: ${e.message}`);
    return null;
  }
}

// Unisce il giudizio AI a quello per parole chiave tenendo sempre il più prudente.
export function unisciGiudizio(news, ai) {
  if (!ai || !news) return news;
  return {
    ...news,
    sentiment: Math.min(news.sentiment, ai.sentiment),
    rischioEvento: news.rischioEvento || ai.rischio_evento,
    commentoAI: ai.commento,
  };
}
