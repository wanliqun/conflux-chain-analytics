// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

contract EvmReceiver {
    constructor() payable {}
    function accept() external payable {}
    function reject() external payable { revert("controlled revert"); }
}

contract RevertingConstructor {
    constructor() payable { revert("controlled constructor revert"); }
}

contract CoreDriver {
    address constant CROSS_SPACE = 0x0888000000000000000000000000000000000006;

    function invoke(bytes20 receiver, bytes4 selector, uint256 value) private returns (bool) {
        (bool ok,) = CROSS_SPACE.call{value: value}(
            abi.encodeWithSignature("callEVM(bytes20,bytes)", receiver, abi.encodePacked(selector))
        );
        return ok;
    }

    function callSuccess(bytes20 receiver) external payable {
        require(invoke(receiver, EvmReceiver.accept.selector, msg.value));
    }

    function callFailure(bytes20 receiver) external payable {
        require(invoke(receiver, EvmReceiver.reject.selector, msg.value));
    }

    function catchFailure(bytes20 receiver) external payable {
        require(!invoke(receiver, EvmReceiver.reject.selector, msg.value));
    }

    function mixed(bytes20 receiver) external payable {
        require(msg.value == 6);
        require(invoke(receiver, EvmReceiver.accept.selector, 1));
        require(!invoke(receiver, EvmReceiver.reject.selector, 2));
        require(invoke(receiver, EvmReceiver.accept.selector, 3));
    }

    function revertAfterSuccess(bytes20 receiver) external payable {
        require(invoke(receiver, EvmReceiver.accept.selector, msg.value));
        revert("controlled parent revert");
    }

    function catchCreateFailure(bytes calldata init) external payable {
        (bool ok,) = CROSS_SPACE.call{value: msg.value}(abi.encodeWithSignature("createEVM(bytes)", init));
        require(!ok);
    }
}
