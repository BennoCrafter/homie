# Updated by .github/workflows/release.yml on every tagged release.
class Homie < Formula
  desc "Run a Mac home server's compose apps: updates, backups, health checks and a portal"
  homepage "https://github.com/BennoCrafter/homie"
  url "https://github.com/BennoCrafter/homie/archive/refs/tags/v0.3.0.tar.gz"
  sha256 "369b4c77994508f40fc660e313d9e3ebca2a17d45690afd8d71c6f0ef226e2f7"
  license "MIT"

  depends_on :macos
  depends_on "python@3.14"

  def install
    libexec.install Dir["*"]
    (bin/"homie").write <<~SH
      #!/bin/sh
      exec "#{Formula["python@3.14"].opt_bin}/python3.14" "#{libexec}/bin/homie" "$@"
    SH
  end

  test do
    assert_equal version.to_s, shell_output("#{bin}/homie --version").strip
  end
end
