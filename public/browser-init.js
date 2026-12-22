if ('customElements' in window) {
  var issue = document.getElementById('browser-issue')
  if (issue) issue.style.display = 'none'
} else {
  if (navigator.language === 'zh-CN') {
    var issueEl = document.getElementById('browser-issue')
    if (issueEl) issueEl.textContent = '您的浏览器不支持或者版本过低，请尝试更新。'
  }
}

function isTouchDevice() {
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0 || navigator.msMaxTouchPoints > 0
}

document.addEventListener('DOMContentLoaded', function () {
  function handleTouchStart() {
    document.body.classList.add('no-hover')
    window.removeEventListener('touchstart', handleTouchStart)
    window.addEventListener('mousemove', handleMouseMove)
  }

  function handleMouseMove() {
    document.body.classList.remove('no-hover')
    window.removeEventListener('mousemove', handleMouseMove)
    window.addEventListener('touchstart', handleTouchStart)
  }

  if (isTouchDevice()) {
    document.body.classList.add('no-hover')
    window.addEventListener('mousemove', handleMouseMove)
  } else {
    window.addEventListener('touchstart', handleTouchStart)
  }
})
