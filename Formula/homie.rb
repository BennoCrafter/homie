# Updated by .github/workflows/release.yml on every tagged release.
class Homie < Formula
  desc "Run a Mac home server's compose stacks: automations, updates, backups, health and a portal"
  homepage "https://github.com/BennoCrafter/homie"
  url "https://github.com/BennoCrafter/homie/releases/download/v1.5.2/homie-1.5.2.tar.gz"
  sha256 "59740f28fa6cad852fa10b34a99b63c14a75b44413cdd453abc2206ebfcad085"
  license "MIT"

  depends_on :macos
  depends_on "uv"

  def install
    libexec.install Dir["*"]
    # The first run of a version makes its venv from uv.lock (PyPI wheels, Python 3.13 fetched by uv if missing)
    (bin/"homie").write <<~SH
      #!/bin/sh
      export UV_PROJECT_ENVIRONMENT="$HOME/.local/share/homie/venv-#{version}"
      exec "#{Formula["uv"].opt_bin}/uv" run --quiet --frozen --no-dev --python 3.13 --project "#{libexec}" homie "$@"
    SH
  end

  test do
    assert_equal version.to_s, shell_output("#{bin}/homie version").strip
  end
end
