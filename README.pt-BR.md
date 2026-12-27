# wherelost

Rode o seu app Node.js e veja onde o `AsyncLocalStorage` perde o contexto, e quem perdeu.

[![CI](https://github.com/marden-melo/wherelost/actions/workflows/ci.yml/badge.svg)](https://github.com/marden-melo/wherelost/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/wherelost)](https://www.npmjs.com/package/wherelost)

[English](https://github.com/marden-melo/wherelost/blob/main/README.md)

O id da requisição, o usuário, o cliente e o trace ficam em um `AsyncLocalStorage`, e cada log e cada consulta leem dali. Aí alguma biblioteca guarda um callback e chama depois, de outro lugar. Agora o `getStore()` é `undefined` ou, pior, traz o usuário de **outra requisição**. Não dá erro nenhum, e só acontece com mais de uma requisição ao mesmo tempo.

[O manual do Node.js](https://nodejs.org/api/async_context.html#troubleshooting-context-loss) manda procurar escrevendo o `getStore()` no log depois de cada chamada suspeita. O wherelost faz isso por você, em todo o código de uma vez, inclusive nas bibliotecas:

```sh
npx wherelost -- node examples/server.js
```

Este é [um servidor pequeno](https://github.com/marden-melo/wherelost/blob/main/examples/server.js) que recebe três requisições:

```
[req-ana] asked for ana
[req-bia] asked for bia
[req-caio] asked for caio
[req-ana] found Customer ana
[req-ana] found Customer bia
[req-ana] found Customer caio

wherelost  Node.js 22.24.0

Got the context of somebody else
  lost by examples/batch.js:12, when it called examples/server.js:12
    read at examples/server.js:7, called from examples/server.js:13  2 times
```

A saída é real. A Bia e o Caio apareceram no log como Ana, porque o `batch.js` chama os três callbacks juntos, no contexto da primeira. Se uma consulta usasse esse contexto para escolher o cliente, seria o cliente errado.

Nada muda no seu código. Use o app enquanto ele roda, com algumas requisições ao mesmo tempo, ou rode os seus testes com ele:

```sh
npx wherelost -- npm test
```

## Acontece em bibliotecas que você usa

- O `multer` 1.4.4 [perde o contexto](https://github.com/expressjs/multer/issues/1111) depois de um upload que não chega em um pedaço só. Com um arquivo pequeno no teste funciona, com um de verdade não. É isto que o wherelost diz, sem os caminhos longos:

  ```
  Lost the context
    lost by multer/lib/make-middleware.js:53, when it called router/lib/route.js:125
      read at test/apps/upload.cjs:12  3 times
  ```

- No `pg`, o callback de `pool.query(text, callback)` [pode rodar no contexto de outra requisição](https://github.com/brianc/node-postgres/issues/2533). Com `await` fica certo.
- Também acontece [com o corpo de uma requisição](https://github.com/nodejs/node/issues/41285) no próprio Node.js.

## Como corrigir

Prenda o callback ao contexto em que ele foi escrito:

```js
import { AsyncResource } from 'node:async_hooks'

findCustomer(
  id,
  AsyncResource.bind((customer) => {
    log(`found ${customer.name}`)
  }),
)
```

Ou transforme em uma promise, com `util.promisify`: o que vem depois de um `await` mantém o contexto. Se o callback é de uma biblioteca, como em um middleware do Express, prenda o `next`:

```js
app.post('/', (request, response, next) => {
  upload.single('file')(request, response, AsyncResource.bind(next))
})
```

## Mantenha corrigido

O wherelost termina com 1 quando um contexto se perde, então ele pode rodar os seus testes no CI no lugar do comando de sempre.

| Opção             |                                                                                               |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `--allow <place>` | Um arquivo, ou uma pasta como `node_modules/multer`, que pode perder o contexto. Pode repetir |
| `--strict`        | Falha também pelo que foi visto em um contexto só                                             |
| `--json`          | Mostra o relatório em JSON. O que o seu comando escreve vai então para o stderr               |

| Código de saída | Significado                                                           |
| --------------- | --------------------------------------------------------------------- |
| `0`             | Nenhum contexto se perdeu                                             |
| `1`             | Um contexto se perdeu                                                 |
| `2`             | O app não usou nenhum contexto, ou o wherelost não pôde observar tudo |

Se o seu comando falha, o código de saída dele é mantido.

## Como ele sabe

Quando o Node.js carrega um arquivo, o wherelost acrescenta um pouco de código às funções, na memória. Uma função escrita dentro de outra lembra o contexto que havia ali. Quando ela roda, compara com o contexto de agora. Se não é o mesmo, nem um que começou dentro dele, o contexto se perdeu exatamente ali.

Só isso é comum e não faz mal: bibliotecas fazem o tempo todo e ninguém percebe. Por isso, só conta quando algum código lê o storage em seguida e recebe outra coisa.

Uma função criada na primeira requisição e guardada para todas, como um logger, também roda em muitos contextos, e isso está certo. O wherelost vê que é a mesma função e deixa de fora. Quando viu uma função em um contexto só, ele não tem como saber, então avisa e não falha.

## Testado com

Apps corretos em Express 5, Fastify 5, Koa, Hono, NestJS com `nestjs-cls`, OpenTelemetry, `pg`, DataLoader e `generic-pool`, com 30 ou mais requisições ao mesmo tempo, em que ele tem de ficar em silêncio. E os mesmos callbacks perdidos de propósito, em que ele tem de contar cada um.

Também com Next.js 16.5 (`next dev` e `next start`), Vitest 5.1, Jest 30.5, tsx e TypeScript, no Linux com Node.js 22, 24 e 26.

## Limites

- **Só vê o código que roda**, e uma mistura entre requisições precisa de requisições ao mesmo tempo.
- **Só funções escritas dentro de outras.** Se uma biblioteca recebe uma função do nível principal de um arquivo, ele não sabe em que contexto ela deveria rodar.
- **O que se perde em um generator ou em um `for await`** não é visto.
- **Um callback que roda muitas vezes, em vários contextos errados,** parece uma função guardada de propósito e fica de fora.
- **Ele diz quem chamou o callback.** A causa quase sempre está ali e, às vezes, um pouco antes, em quem o guardou.
- **Código criado com `eval` ou `new Function`** não é visto. Um arquivo que ele não consegue ler como JavaScript aparece no relatório.
- **Um processo não é observado** se um script substitui `NODE_OPTIONS` ou se ele começa com um ambiente sem essa variável. O relatório lista esses em `Not watched`.
- **Deixa o app mais lento**, então use em desenvolvimento e em testes. Um servidor Express pequeno levou cerca de 10% a mais por requisição, e a partida é mais lenta, porque cada arquivo é alterado.

O relatório tem lugares do seu código e contagens. O que está em um contexto nunca é escrito, e nada é enviado a lugar nenhum.

Precisa do Node.js 22.22.3, 24.12 ou mais novo. Os mais antigos têm um defeito que quebra apps com tsx. A única dependência é o [acorn](https://github.com/acornjs/acorn), que lê JavaScript.

## Como contribuir

O [CONTRIBUTING.md](https://github.com/marden-melo/wherelost/blob/main/CONTRIBUTING.md) mostra onde fica cada coisa. Se o wherelost acusar uma linha que mantém o contexto, abra uma issue: esse é o erro que mais importa aqui.

## Apoio

O wherelost é gratuito e vai continuar gratuito. Se ele ajudou você, dá para [apoiar pelo GitHub Sponsors](https://github.com/sponsors/marden-melo), de qualquer país, ou [pelo Mercado Pago](https://link.mercadopago.com.br/hangup), se você está no Brasil.

## Licença

[MIT](https://github.com/marden-melo/wherelost/blob/main/LICENSE)
