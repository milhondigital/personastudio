# Persona Studio

Painel para criar personagens e trocar a pessoa de um vídeo pelo personagem, usando a **API oficial do Higgsfield**.
Cada aluno conecta a própria chave da API, então os gastos caem na conta dele.

- **Estúdio:** escolhe o(s) personagem(ns) e o(s) vídeo(s) base (upload ou link do TikTok/Instagram) e clica em Gerar.
- **Personagens:** cria por descrição (gera 4 opções com IA) ou com fotos; organiza em pastas e favoritos.
- **Fila:** mostra o que está rodando, os erros (com "Tentar de novo") e os prontos.
- **Galeria:** vídeos prontos por 30 dias, com busca, filtro por modelo, favoritos e comparação lado a lado.
- **Configurações:** conecta, verifica e troca a chave Higgsfield; mostra os modelos e preços.

## Como funciona

```
Navegador (React)  →  servidor Node (Express + SQLite)  →  API Higgsfield (api.higgsfield.ai)
                         │ chave do aluno criptografada (AES-256-GCM)
                         │ worker: envia → acompanha status → baixa o resultado
                         └ data/ (banco + imagens + vídeos)
```

1. O vídeo é enviado ao servidor, convertido para MP4 se preciso, e a duração é conferida com `ffprobe`.
2. O worker sobe as imagens do personagem e o vídeo para o CDN do Higgsfield (`/files/generate-upload-url`).
3. Ele pede o preço exato (`/estimate/...`, que não cobra nada) e envia com `Idempotency-Key`, para não cobrar duas vezes.
4. Ele consulta `/requests/{id}/status` com espera crescente (de 2 a 10 s) e, quando fica pronto, baixa o vídeo para `data/results`.
5. Limite de gerações simultâneas (429/400): o job espera e tenta de novo sozinho. Pedidos que terminam em `failed` ou `nsfw` não são cobrados pelo Higgsfield.

## Rodar no seu computador

Precisa de **Node 20+** e **ffmpeg**. Para links do TikTok/Instagram, precisa também do **yt-dlp** (`pip install yt-dlp`).

```bash
npm install
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # cole em APP_SECRET no .env
npm run dev
```

Abra http://localhost:5173, crie uma conta e vá em **Configurações**. Lá, cole sua chave no formato `KEY_ID:KEY_SECRET`.
A chave é criada no console da API do Higgsfield, que é pré-pago em dólar e separado da assinatura do app.

## Colocar no ar (VPS)

```bash
npm install && npm run build
npm start            # serve o site e a API na porta do .env (padrão 3000)
```

Use um proxy com HTTPS na frente (Caddy ou Nginx) e um gerenciador de processo (pm2 ou systemd).
Faça backup da pasta `data/` e **não perca o `APP_SECRET`**: sem ele, as chaves salvas não podem mais ser lidas.

## Trocar ou adicionar modelos

Tudo fica em `server/models.ts`: caminho do endpoint, limites, resoluções, preço de tabela e corpo do pedido.
Os estilos de criação de personagem (prompts base) ficam no mesmo arquivo.

**Confira com uma chave real antes de abrir para alunos:**
- `higgsfield/genjutsu/motion-transfer/v1.0` aceita vídeo de 4 s ou mais e usa até 30 s.
- O endpoint do **Genjutsu Light** não está na referência pública da API. Se for recusado, remova-o do catálogo.
- O modelo de imagem padrão é o Flux Kontext Max. Se quiser outro (por exemplo, GPT Image), troque o `endpoint` e o `body` conforme a doc em docs.higgsfield.ai.

## Avisos

- **Direitos:** use personagens originais. Personagens de desenhos e filmes, e rostos de pessoas reais sem autorização, podem dar problema jurídico, e os termos do Higgsfield proíbem conteúdo com menores e contornar a moderação.
- **Vídeos de terceiros:** baixar vídeos do TikTok/Instagram para reutilizar pode violar os termos dessas plataformas e direitos autorais. Oriente os alunos a usar vídeos próprios ou licenciados.
- A API do Higgsfield **não tem endpoint de saldo**. O "gasto" no topo é a soma dos `/estimate` dos vídeos prontos.
- Os arquivos em `/files/...` exigem login, mas não conferem o dono (os nomes são aleatórios). Se precisar de isolamento forte entre alunos, adicione essa checagem em `server/index.ts`.

## Estrutura

```
server/
  index.ts       servidor Express (API + arquivos + front compilado)
  api.ts         rotas: login, chave Higgsfield, personagens, rascunhos, uploads, jobs
  worker.ts      fila no banco: envia ao Higgsfield, acompanha status, baixa resultados, limpa vencidos
  higgsfield.ts  cliente da API REST (submit, status, cancel, estimate, upload)
  models.ts      catálogo de modelos e estilos
  media.ts       ffprobe/ffmpeg, yt-dlp, downloads
  db.ts          esquema SQLite
  crypto.ts      criptografia da chave e hash de senha
web/src/
  pages/         Studio, Characters, Queue, Gallery, Settings, Login
  components/    JobCard, CharacterTile, Modal, usePoll
```
