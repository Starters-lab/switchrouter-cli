require "language/node"

class Switchrouter < Formula
  desc "Official SwitchRouter CLI — Connect Claude Code, OpenCode, and Codex CLI"
  homepage "https://switchrouter.ai/docs/connect"
  url "https://registry.npmjs.org/switchrouter/-/switchrouter-0.1.0.tgz"
  sha256 "REPLACE_WITH_PUBLISHED_TARBALL_SHA256"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *Language::Node.std_npm_install_args(libexec)
    bin.install_symlink Dir["#{libexec}/bin/*"]
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/sr --version")
  end
end
