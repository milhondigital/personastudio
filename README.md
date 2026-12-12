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
5. **Vídeos de até 60 s:** se o vídeo passa do limite do modelo (30 s no Genjutsu, 15 s no Light), ele é cortado em partes iguais. Cada parte vira um pedido separado e, no fim, tudo é juntado com o áudio original. Na Fila aparece "2/4 partes prontas". Se uma parte falha, as que ainda não começaram são canceladas.
6. Limite de gerações simultâneas (429/400): o job espera e tenta de novo sozinho. Pedidos que terminam em `failed` ou `nsfw` não são cobrados pelo Higgsfield.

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

## Colocar no ar (VPS com Docker)

Serve qualquer VPS Linux com 2 GB de RAM ou mais (Hetzner, DigitalOcean, Contabo, Hostinger VPS…). O `docker-compose.yml` sobe o app e o Caddy, que cuida do HTTPS sozinho.

1. No painel do seu domínio, crie um registro **A** (ex.: `studio.seusite.com.br`) apontando para o IP da VPS.
2. Na VPS, instale o Docker:
   ```bash
   curl -fsSL https://get.docker.com | sh
   ```
3. Baixe o projeto e configure:
   ```bash
   git clone https://github.com/milhondigital/personastudio.git && cd personastudio
   cp .env.example .env
   nano .env    # preencha DOMAIN e APP_SECRET (e HF_CREDENTIALS se quiser uma chave do sistema)
   ```
4. Suba:
   ```bash
   docker compose up -d --build
   ```
   Abra `https://SEU_DOMINIO`. O certificado sai sozinho em alguns segundos. As portas 80 e 443 precisam estar abertas.

**Atualizar** depois de mudanças no GitHub:
```bash
git pull && docker compose up -d --build
```

**Backup:** os dados ficam no volume `app-data`. Para copiar:
```bash
docker compose cp app:/data ./backup-$(date +%F)
```

**Não perca o `APP_SECRET`**: sem ele, as chaves salvas dos alunos não podem mais ser lidas. Se ele mudar, o sistema apaga as chaves ilegíveis e cada aluno cola a dele de novo.

Sem Docker: `npm install && npm run build && npm start`, com ffmpeg e yt-dlp instalados, um proxy HTTPS (Caddy/Nginx) na frente e pm2 ou systemd para manter o processo no ar.

## Trocar ou adicionar modelos

Tudo fica em `server/models.ts`: caminho do endpoint, limites, resoluções, preço de tabela e corpo do pedido.
Os estilos de criação de personagem (prompts base) ficam no mesmo arquivo.

**Confira com uma chave real antes de abrir para alunos:**
- `higgsfield/genjutsu/motion-transfer/v1.0` aceita vídeo de 4 s ou mais e usa até 30 s.
- O endpoint do **Genjutsu Light** não está na referência pública da API. Se for recusado, remova-o do catálogo.
- O modelo de imagem padrão é o Flux Kontext Max. Para adicionar outro (por exemplo, GPT Image 2.5), copie o bloco em `IMAGE_MODELS` e troque `endpoint` e `body` pelos da página do modelo em docs.higgsfield.ai. Com mais de um modelo, aparece um seletor na tela de criar personagem.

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
