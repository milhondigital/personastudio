// Catálogo de modelos. Para trocar/adicionar modelos, edite só este arquivo.
// Os caminhos e campos vêm da doc do Higgsfield; confira em https://docs.higgsfield.ai
// (ou no catálogo open.higgsfield.ai) se algum for recusado.

export interface ImageModel {
  id: string;
  label: string;
  endpoint: string;
  body(prompt: string, seed: number): object;
}

export interface VideoModel {
  id: string;
  label: string;
  endpoint: string;
  minSeconds: number;
  maxSeconds: number;
  maxImages: number;
  resolutions: string[];
  /** Vídeos maiores que maxSeconds são divididos em partes automaticamente (até 60 s no total). */
  /** Preço de tabela em US$/s (antes do /estimate). Cobra-se saída + entrada. */
  listUsdPerSecond?: Record<string, number>;
  note: string;
  body(input: { videoUrl: string; imageUrls: string[]; prompt: string; resolution: string }): object;
}

// Para adicionar outro modelo de imagem (ex.: GPT Image), copie o bloco abaixo e troque `endpoint` e `body`
// pelos valores da página do modelo em docs.higgsfield.ai. Ele aparece sozinho na tela de criar personagem.
export const IMAGE_MODELS: ImageModel[] = [
  {
    id: "flux-kontext-max",
    label: "Flux Kontext Max",
    endpoint: "flux-pro/kontext/max/text-to-image",
    body: (prompt, seed) => ({ prompt, aspect_ratio: "3:4", safety_tolerance: 2, seed }),
  },
];

export const VIDEO_MODELS: VideoModel[] = [
  {
    id: "genjutsu",
    label: "Higgsfield Genjutsu",
    endpoint: "higgsfield/genjutsu/motion-transfer/v1.0",
    minSeconds: 4,
    maxSeconds: 30,
    maxImages: 8,
    resolutions: ["720p", "1080p"],
    note: "Troca a pessoa do vídeo pelo personagem e mantém movimento, câmera, fundo e luz.",
    body: ({ videoUrl, imageUrls, prompt, resolution }) => ({ video_url: videoUrl, image_urls: imageUrls, prompt, resolution }),
  },
  {
    id: "genjutsu-light",
    label: "Higgsfield Genjutsu Light",
    endpoint: "higgsfield/genjutsu-light/motion-transfer/v1.0",
    minSeconds: 4,
    maxSeconds: 15,
    maxImages: 8,
    resolutions: ["480p", "720p", "1080p"],
    listUsdPerSecond: { "480p": 0.05, "720p": 0.1, "1080p": 0.2 },
    note: "Versão mais barata (endpoint ainda não confirmado na doc pública).",
    body: ({ videoUrl, imageUrls, prompt, resolution }) => ({ video_url: videoUrl, image_urls: imageUrls, prompt, resolution }),
  },
];

/** Estilos de criação de personagem (prompt base). Crie os seus. */
export const CHARACTER_STYLES: Record<string, { label: string; template: (desc: string) => string }> = {
  caricatura: {
    label: "Caricatura em estúdio",
    template: (d) =>
      `Hyper-realistic caricature portrait photo of ${d}. Exaggerated facial features, ` +
      `head and shoulders, facing the camera, solid warm mustard-yellow studio background, ` +
      `soft studio lighting, sharp focus, 85mm lens. Original character, not a celebrity.`,
  },
  realista: {
    label: "Retrato realista",
    template: (d) =>
      `Photorealistic portrait of ${d}, head and shoulders, facing the camera, neutral studio background, ` +
      `natural soft light, sharp focus. Original character, not a celebrity.`,
  },
  livre: { label: "Prompt livre", template: (d) => d },
};

export const imageModel = (id?: string) => IMAGE_MODELS.find((m) => m.id === id) ?? IMAGE_MODELS[0];
export const videoModel = (id?: string) => VIDEO_MODELS.find((m) => m.id === id);
