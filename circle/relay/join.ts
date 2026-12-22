/**
 * The page an invite link opens: `/join#<code>`. The code stays in the fragment, so the relay never sees it. The page
 * asks once for the address of the person's Ultimate, keeps it in this browser, and opens Settings → Circle there.
 */
export const JOIN_PAGE = `<!doctype html><meta name="viewport" content="width=device-width"><title>Join a circle</title>
<style>body{font:16px system-ui;max-width:28rem;margin:3rem auto;padding:0 1rem}input,button{font:inherit;padding:.6rem;width:100%;box-sizing:border-box;margin:.3rem 0}</style>
<h2>Join a circle</h2><p>Open this invite in your Ultimate. Its address:</p>
<form><input id="u" placeholder="https://my-machine.example:4747" required><button>Open in Ultimate</button></form>
<script>
const code = location.hash.slice(1), u = document.getElementById('u'), form = document.querySelector('form')
u.value = localStorage.getItem('ultimate') || ''
form.onsubmit = (e) => {
  e.preventDefault()
  const url = new URL(u.value.trim())
  if (!/^https?:$/.test(url.protocol)) return
  localStorage.setItem('ultimate', url.origin)
  location.href = url.origin + '/?circle-invite=' + encodeURIComponent(code)
}
if (!code) form.outerHTML = '<p>This link has no invite code. Ask for a new one.</p>'
</script>`
