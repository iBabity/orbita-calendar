# Publicar na Cloudflare

Este guia coloca o Órbita no ar na sua própria conta Cloudflare (Workers + D1), para usar de qualquer lugar sem depender do computador de casa. O plano gratuito da Cloudflare atende o uso pessoal.

## Como fica o login

Na versão publicada, o login é feito com a conta Google, e só entra quem estiver em `ORBITA_ALLOWED_EMAILS`.

- O próprio Worker cuida de `/signin-with-chatgpt`, `/callback` e `/signout-with-chatgpt`. Ele confere o e-mail verificado no Google e grava uma sessão assinada (cookie `__Host-orbita-session`, válida por 30 dias).
- Quem não está na lista não recebe sessão. A lista é conferida em toda requisição, então tirar um e-mail dela corta o acesso na hora.
- Cabeçalhos de identidade enviados de fora são sempre descartados. Sem as credenciais configuradas, o login responde 503 e o calendário continua fechado.
- O login só identifica a pessoa (`openid email profile`). Conectar o Google Calendar continua sendo um passo separado, feito dentro do app.
- Nada disso muda o `npm run dev`, que segue com o login local de teste.

## Passo a passo

Todos os comandos rodam na pasta do projeto.

### 1. Conta Cloudflare e banco

Crie uma conta gratuita em https://dash.cloudflare.com/sign-up, se ainda não tiver. Depois:

```sh
npm run cf:setup
```

Ele abre o navegador para você autorizar o Wrangler na sua conta e cria o banco D1 `orbita-db`. O id do banco fica em `cloudflare.deploy.json`, que não vai para o git.

### 2. Primeira publicação

```sh
npm run cf:deploy
```

Ele compila, cria as tabelas no D1 e publica o Worker `orbita`. Na primeira vez, a Cloudflare pode pedir para escolher um subdomínio `workers.dev`. No fim aparece o endereço, algo como `https://orbita.SEU-SUBDOMINIO.workers.dev`. Abrindo agora, você vê a página de apresentação e o login ainda responde que não está configurado, o que é esperado.

### 3. Google Cloud

No [Google Cloud Console](https://console.cloud.google.com/apis/credentials), abra a credencial OAuth que você já usa (tipo Aplicativo da Web) e acrescente:

- Em **Origens JavaScript autorizadas**: `https://orbita.SEU-SUBDOMINIO.workers.dev`
- Em **URIs de redirecionamento autorizados**:
  - `https://orbita.SEU-SUBDOMINIO.workers.dev/callback` (login)
  - `https://orbita.SEU-SUBDOMINIO.workers.dev/api/google-auth/callback` (conexão do Calendar)

Pode manter os endereços locais que já estão lá. Se a tela de consentimento estiver em modo de teste, confira se o seu e-mail está em **Usuários de teste**.

### 4. Credenciais no servidor

```sh
npm run cf:secrets
```

Ele pergunta o endereço do site, o Client ID, o Client Secret e os e-mails com acesso. As chaves de criptografia e de sessão são geradas automaticamente na primeira vez e gravadas como segredos do Worker, sem passar pelo git. Para trocar só a lista de e-mails depois, rode o mesmo comando de novo: as chaves existentes são mantidas. Use `npm run cf:secrets -- --rotate-keys` apenas se quiser gerar chaves novas, sabendo que isso desloga todo mundo e exige reconectar o Google.

### 5. Testar

Abra o endereço, clique em **Entrar com conta autorizada**, escolha sua conta Google e depois conecte o Google Calendar pelo app. Em outro navegador, sem login, `/api/events` deve responder 401.

## Atualizações

Depois de cada mudança no código, rode `npm run cf:deploy`. As migrações novas do banco são aplicadas antes da publicação.

## Domínio próprio (opcional)

Se tiver um domínio na Cloudflare, adicione-o em **Workers & Pages > orbita > Settings > Domains & Routes**. Depois rode `npm run cf:secrets` com o novo endereço e cadastre os dois retornos novos no Google. O login só acontece no endereço informado ali; acessos pelo outro endereço são levados para ele.

## Levar os dados do computador local

A versão publicada começa com o banco vazio. Para copiar os eventos e as agendas do `npm run dev`:

1. Entre no site publicado e conecte o Google (ou crie um evento de teste), para o seu usuário online existir.
2. No computador onde você usa o `npm run dev`, rode `npm run cf:migrate`.

Ele lê o banco local em `.wrangler/state`, mostra quantos eventos, nomes, cores e agendas excluídas vai copiar e pede confirmação. Copia apenas para o seu usuário online, sem alterar o banco local. Pode rodar de novo sem duplicar nada. A conexão Google local não é copiada; conecte o Google de novo na versão online.
