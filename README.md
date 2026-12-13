# Tico Media API

Backend unificado do website e dos recursos de mídia do Tico Bot. Reúne autenticação, perfis, recursos sociais, TicoBox, Stories, administração e PPP proxy no mesmo serviço que atende avatares e histórico de visualizações. Mantém as coleções do banco principal e os arquivos do cluster Social-Tico separados.

## Funcionalidades

- GET /health: verificação de saúde para o Render.
- Todas as rotas do antigo Site API: autenticação, perfis, busca, notas, notificações, seguidores, privacidade, ranking, jogos, administração, PPP proxy, TicoBox, perguntas e Stories.
- GET /api/user/avatar/:profileId: leitura pública da foto associada ao UID público.
- PUT /api/user/avatar: envio autenticado da foto do usuário conectado.
- DELETE /api/user/avatar: remoção autenticada da própria foto.
- GET /api/user/profile-views: histórico privado e paginado de visitantes.
- PATCH /api/user/profile-views/privacy: ativação ou desativação do histórico.
- POST /api/user/profile/:username/view: registro de uma visita elegível.

As imagens são validadas e convertidas para WebP, com dimensão máxima de 512 × 512. O GridFS mantém somente a versão mais recente de cada foto e serializa operações por usuário para evitar conflitos entre uploads simultâneos.

O histórico conserva os últimos 10 dias e só registra visitas quando as duas contas mantêm o recurso ativado. Perfis privados exigem acompanhamento aprovado; bloqueios impedem o registro e a exibição. Desativar o recurso remove os registros de entrada e saída associados à conta.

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
| MONGO_URI | Sim | URI do MongoDB principal do Tico. Usada para autenticar usu?rios, atualizar avatarUpdatedAt e profileViewHistoryEnabled e acessar usuarios, profileviews, userblocks, follows e lidmappings. |
| MONGODB_SOCIAL_URI | Sim | URI do cluster Social-Tico. O serviço seleciona o banco social_tico e o bucket GridFS profileAvatars. |
| JWT_SECRET | Sim | O mesmo segredo usado pela API que emite os JWTs de sessão do Tico. |
| BOT_INTERNAL_API_URL | Sim em produção | Ponte HTTPS para o serviço do Tico Bot, usada por ações sociais que precisam interagir com o WhatsApp. |
| BOT_BRIDGE_SECRET | Sim em produção | Segredo HMAC compartilhado com o Tico Bot para autenticar a ponte interna. |
| ADMIN_KEY / CONTAS_KEY / OTP_SECRET | Conforme os recursos administrativos utilizados | Segredos usados pelo painel administrativo, seção Contas e autenticação de dois fatores. |
| TRUST_PROXY | Não | Defina como 1 quando estiver atrás do proxy do Render. |
| CORS_ORIGINS | Não | Origens separadas por vírgula. O padrão permite GitHub Pages e preview local. |
| PORT | Não | Preenchida automaticamente pelo Render; localmente o padrão é 3101. |

### Permissões MongoDB

- A conexão principal precisa ler a coleção usuarios, atualizar avatarUpdatedAt e profileViewHistoryEnabled e administrar a coleção profileviews, incluindo seus índices TTL e únicos. Também precisa ler userblocks, follows e lidmappings para aplicar as regras de privacidade.
- A conexão Social-Tico precisa ler e gravar no banco social_tico para administrar o GridFS profileAvatars.
- Mantenha as duas URIs separadas. As fotos não são gravadas no banco principal do bot.

## Configuração local

1. Copie o arquivo .env.example para .env.
2. Preencha as variáveis com credenciais de desenvolvimento.
3. Execute npm ci, npm test e npm start.

A API unificada local escuta na porta 3101 por padrão, a mesma origem usada anteriormente pelo Site API.

## Integração com o website

O website usa https://tico-media-api.onrender.com/api tanto para mídia quanto para todos os recursos que antes dependiam do Tico Site API. A API do bot em https://tico-bot-mt64.onrender.com/api permanece separada para operações próprias do bot; não existe mais dependência de um host tico-site-api.

O envio e a remoção de fotos e o acesso ao histórico exigem Authorization: Bearer JWT emitido pela autenticação existente do Tico. O serviço valida assinatura, expiração, versão da sessão e vínculo do UID com o usuário no banco principal.

## Segurança e privacidade

- Não há endpoint de listagem ou enumeração de imagens.
- O UID precisa existir na coleção usuarios antes que uma foto possa ser lida.
- O usuário só pode enviar ou remover a própria foto.
- Uploads aceitam JPEG, PNG e WebP, com limite de 8 MB antes da otimização.
- O histórico é acessível somente pela conta proprietária, exclui visitantes sem adesão e respeita bloqueios e perfis privados.
- Os endpoints sociais recusam tokens de acesso limitado a perfil.
- CORS não substitui autenticação; operações de escrita sempre exigem JWT.
- Nunca versione arquivos .env, URIs MongoDB, JWTs ou credenciais.
