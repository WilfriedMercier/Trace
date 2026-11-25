import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { createUser } from './auth.js'

function readHidden(prompt) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    return Promise.reject(
      new Error('La création de compte doit être lancée dans un terminal.'),
    )
  }

  return new Promise((resolve, reject) => {
    let value = ''
    const previousRawMode = stdin.isRaw

    const finish = (error) => {
      stdin.off('data', handleData)
      stdin.setRawMode(previousRawMode)
      stdin.pause()
      stdout.write('\n')
      if (error) reject(error)
      else resolve(value)
    }

    const handleData = (chunk) => {
      for (const character of chunk) {
        if (character === '\u0003') {
          finish(new Error('Création de compte annulée.'))
          return
        }
        if (character === '\r' || character === '\n') {
          finish()
          return
        }
        if (character === '\u007f' || character === '\b') {
          value = Array.from(value).slice(0, -1).join('')
          continue
        }
        if (character >= ' ') value += character
      }
    }

    stdout.write(prompt)
    stdin.setEncoding('utf8')
    stdin.setRawMode(true)
    stdin.resume()
    stdin.on('data', handleData)
  })
}

async function main() {
  const interface_ = createInterface({ input: stdin, output: stdout })
  const email = (await interface_.question('Adresse e-mail : ')).trim()
  interface_.close()

  const password = await readHidden('Mot de passe (saisie masquée) : ')
  const confirmation = await readHidden('Confirmer le mot de passe : ')
  if (password !== confirmation) {
    throw new Error('Les mots de passe ne correspondent pas.')
  }

  await createUser(email, password)
  console.log('Compte créé.')
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
