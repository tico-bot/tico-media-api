# Tico Media API

Serviço independente de mídia do Tico Bot. Armazena fotos de perfil no cluster MongoDB Social-Tico, separado do banco principal do bot.

## Funcionalidades

- GET /health: verificação de saúde para o Render.
- GET /api/user/avatar/:profileId: leitura pública da foto associada ao UID público.
- PUT /api/user/avatar: envio autenticado da foto do usuário conectado.
- DELETE /api/user/avatar: remoção autenticada da própria foto.

As imagens são validadas e convertidas para WebP, com dimensão máxima de 512 × 512. O GridFS mantém somente a versão mais recente de cada foto e serializa operações por usuário para evitar conflitos entre uploads simultâneos.

## Deploy no Render

O repositório já contém render.yaml. Para que o Render aplique essa configuração:

1. Abra o Render Dashboard e escolha New > Blueprint.
2. Conecte o repositório tico-bot/tico-media-api e selecione a branch main.
3. Mantenha o caminho padrão do Blueprint: render.yaml na raiz do repositório.
4. Preencha as variáveis secretas solicitadas pelo Render.
5. Revise e escolha Deploy Blueprint.

O Blueprint define:
- Build: npm ci, verificação de sintaxe, testes e auditoria das dependências de produção.
- Start: npm start.
- Health check: /health.

Se preferir criar uma Web Service manualmente, use exatamente estes comandos:
- Build Command: npm ci && npm run check && npm test && npm audit --omit=dev
- Start Command: npm start
- Health Check Path: /health

## Variáveis de ambiente

| Variável | Obrigatória | Finalidade |
| --- | --- | --- |
| NODE_ENV | Sim | production |
| MONGO_URI | Sim | URI do MongoDB principal do Tico. Usada para validar o usuário e atualizar avatarUpdatedAt na coleção usuarios. |
| MONGODB_SOCIAL_URI | Sim | URI do cluster Social-Tico. O serviço seleciona o banco social_tico e o bucket GridFS profileAvatars. |
| JWT_SECRET | Sim | O mesmo segredo usado pela API que emite os JWTs de sessão do Tico. |
| CORS_ORIGINS | Não | Origens separadas por vírgula. O padrão permite GitHub Pages e preview local. |
| PORT | Não | Preenchida automaticamente pelo Render. |

### Permissões MongoDB

- A conexão principal precisa consultar a coleção usuarios e atualizar o campo avatarUpdatedAt do documento do usuário autenticado. A permissão MongoDB deve permitir leitura e escrita no banco que contém essa coleção.
- A conexão Social-Tico precisa ler e gravar no banco social_tico para administrar o GridFS profileAvatars.
- Mantenha as duas URIs separadas. As fotos não são gravadas no banco principal do bot.

## Configuração local

1. Copie o arquivo .env.example para .env.
2. Preencha as variáveis com credenciais de desenvolvimento.
3. Execute npm ci, npm test e npm start.

A API local escuta na porta 3102 por padrão.

## Integração com o website

Depois do deploy, configure a URL pública deste serviço como base de mídia no website, com o sufixo /api. Exemplo: https://SEU-SERVICO.onrender.com/api.

O envio e a remoção exigem Authorization: Bearer JWT emitido pela autenticação existente do Tico. O serviço valida assinatura, expiração, versão da sessão e vínculo do UID com o usuário no banco principal.

## Segurança e privacidade

- Não há endpoint de listagem ou enumeração de imagens.
- O UID precisa existir na coleção usuarios antes que uma foto possa ser lida.
- O usuário só pode enviar ou remover a própria foto.
- Uploads aceitam JPEG, PNG e WebP, com limite de 8 MB antes da otimização.
- CORS não substitui autenticação; operações de escrita sempre exigem JWT.
- Nunca versione arquivos .env, URIs MongoDB, JWTs ou credenciais.
