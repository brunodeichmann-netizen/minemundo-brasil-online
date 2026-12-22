# MineMundo Brasil Online

Jogo voxel multiplayer original, feito para jogar com amigos em celulares diferentes através de link de convite. Cada amigo abre o mesmo link publicado, entra na mesma sala e vê os outros jogadores, o chat, os blocos e os baús sincronizados.

## Arquivos

Na raiz do projeto precisam ficar exatamente estes arquivos:

- `index.html` — o jogo que abre no navegador do celular ou PC
- `server.js` — servidor multiplayer
- `package.json` — comando de início
- `README.md` — este guia

Não renomeie os arquivos. O servidor usa somente módulos nativos do Node.js, sem dependências pesadas.

## Publicar grátis pelo celular (GitHub + Render)

1. Baixe e descompacte `minemundo-brasil-online.zip`.
2. Crie uma conta no GitHub e um repositório novo chamado `minemundo-brasil-online`.
3. Envie para a raiz do repositório: `index.html`, `server.js` e `package.json` (o `README.md` é opcional).
4. Confirme o envio com **Commit changes**.
5. Crie uma conta no Render e escolha **New → Web Service**.
6. Conecte o repositório `minemundo-brasil-online`.
7. Configure:
   - **Runtime:** Node
   - **Build Command:** deixe vazio
   - **Start Command:** `npm start`
   - **Instance Type:** Free
8. Toque em **Create Web Service** e aguarde aparecer **Live**.
9. Abra o link público gerado pelo Render. Esse é o link do jogo.

O servidor lê a porta automaticamente de `process.env.PORT`, como o Render exige.

## Jogar com amigos em celulares diferentes

1. Um jogador abre o link público e toca em **🌐 Criar sala online**.
2. Dentro do jogo, toque em **Pausa → 🔗 Convidar amigos** ou abra o celular do jogo em **Amigos → Copiar link de convite**.
3. Envie o link pelo WhatsApp. O link já leva o código, no formato `?sala=CODIGO`.
4. Cada amigo abre o link no próprio celular, coloca o nome e entra na mesma sala.
5. Quem preferir pode tocar em **🔑 Entrar com código** e digitar o código de 6 caracteres.

Funcionam entre aparelhos: jogadores visíveis com nome e personagem, movimento, chat em tempo real, blocos quebrados/colocados, baús, fornalha, relógio/clima da sala e dormir para avançar para a manhã.

## Rodar no computador para testar

```bash
npm start
```

Depois abra `http://localhost:3000`.

## Limites do plano grátis

- O serviço pode dormir após um período sem uso; a primeira abertura pode demorar cerca de 30 a 60 segundos.
- O disco gratuito pode ser resetado em reinícios/novas publicações, apagando salas e construções antigas salvas em `data.json`.
- Para uso sério e permanente, use um plano com disco persistente ou um banco de dados externo.

Arte e código originais, sem arquivos de outros jogos.
