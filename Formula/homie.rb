# Updated by .github/workflows/release.yml on every tagged release.
class Homie < Formula
  desc "Run a Mac home server's compose stacks: automations, updates, backups, health and a portal"
  homepage "https://github.com/BennoCrafter/homie"
  url "https://github.com/BennoCrafter/homie/releases/download/v1.3.0/homie-1.3.0.tar.gz"
  sha256 "b119eed35e90b186b981b81e495af0d6e020982273ea166e6a3973c41694181d"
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
