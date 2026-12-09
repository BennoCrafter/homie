# Updated by .github/workflows/release.yml on every tagged release.
class Homie < Formula
  desc "Run a Mac home server's compose apps: updates, backups, health checks and a portal"
  homepage "https://github.com/BennoCrafter/homie"
  url "https://github.com/BennoCrafter/homie/archive/refs/tags/v0.3.2.tar.gz"
  sha256 "c3caf68507e6fa4256bb6093c94411c5d845e3282e2290441a550042c947dcd6"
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
