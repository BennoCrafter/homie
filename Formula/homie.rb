# Updated by .github/workflows/release.yml on every tagged release.
class Homie < Formula
  desc "Run a Mac home server's compose apps: updates, backups, health checks and a portal"
  homepage "https://github.com/BennoCrafter/homie"
  url "https://github.com/BennoCrafter/homie/archive/refs/tags/v0.2.2.tar.gz"
  sha256 "eed1cdf12246d5a909d2ddd5d7f99a75189f29e8f041627f2d20ebd2102bb0b1"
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
