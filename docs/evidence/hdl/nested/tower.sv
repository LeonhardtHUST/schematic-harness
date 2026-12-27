module stage #(parameter integer N = 1)
  (input logic clk, rst_n, input logic [0:N-1] d, output logic [N-1:0] q);
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) q <= '0;
    else q <= d ^ q;
  end
endmodule

module pair #(parameter integer HI = 0)
  (input logic c, r, input logic [HI:0] x, output logic [0:HI] y);
  logic [HI:0] mid;
  stage #(.N(HI+1)) a (.clk(c), .rst_n(r), .d(x), .q(mid));
  stage #(.N(HI+1)) b (.clk(c), .rst_n(r), .d(mid), .q(y));
endmodule

module tower #(parameter integer W = 2)
  (input logic clk, rst_n, input logic [W-1:0] data, output logic [W-1:0] out);
  logic [W-1:0] mid;
  pair #(.HI(W-1)) lo (.c(clk), .r(rst_n), .x(data), .y(mid));
  pair #(.HI(W-1)) hi (.c(clk), .r(rst_n), .x(mid), .y(out));
endmodule
