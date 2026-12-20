# Updated by .github/workflows/release.yml on every tagged release.
class Homie < Formula
  desc "Run a Mac home server's compose stacks: automations, updates, backups, health and a portal"
  homepage "https://github.com/BennoCrafter/homie"
  url "https://github.com/BennoCrafter/homie/releases/download/v1.5.1/homie-1.5.1.tar.gz"
  sha256 "ad3061f945d0b1cdf32da05454c1a4557215cfb284e770c055066d670806480b"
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
